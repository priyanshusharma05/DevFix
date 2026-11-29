/**
 * DevFix AI Engine - Local Vector Index Service
 *
 * Implements IVectorIndexService using local or cloud embeddings.
 * Chunks workspace files with line ranges, tracks cross-file imports,
 * performs cosine-similarity retrieval, and supports AES-256-GCM encrypted persistence.
 */

import * as fs from 'fs';
import * as path from 'path';
import { IVectorIndexService, RetrievedChunk } from '../core/contracts';
import { IEmbeddingProvider, LocalEmbeddingProvider } from './EmbeddingProvider';
import { ContextSanitizer } from '../context/ContextSanitizer';
import { EnterpriseEncryption, EncryptedPayload } from '../security/LocalPrivacyGuard';
import { ASTAnalyzer } from '../analysis/ASTAnalyzer';

export interface IndexedChunk {
  id: string;
  filePath: string;
  startLine: number;
  endLine: number;
  content: string;
  imports: string[];
  symbols: string[];
  vector: number[];
}

export interface LocalVectorIndexOptions {
  chunkLines?: number;
  chunkOverlapLines?: number;
  embeddingProvider?: IEmbeddingProvider;
}

export class LocalVectorIndex implements IVectorIndexService {
  private readonly embeddingProvider: IEmbeddingProvider;
  private readonly sanitizer: ContextSanitizer;
  private readonly astAnalyzer: ASTAnalyzer;
  private readonly chunkLines: number;
  private readonly chunkOverlapLines: number;
  private chunks: IndexedChunk[] = [];
  private dependencyGraph: Map<string, string[]> = new Map();

  constructor(options: LocalVectorIndexOptions = {}) {
    this.embeddingProvider = options.embeddingProvider ?? new LocalEmbeddingProvider();
    this.sanitizer = new ContextSanitizer();
    this.astAnalyzer = new ASTAnalyzer();
    this.chunkLines = options.chunkLines ?? 40;
    this.chunkOverlapLines = options.chunkOverlapLines ?? 8;
  }

  /**
   * Indexes a single file (splitting into overlapping chunks and extracting dependencies).
   */
  public async indexFile(filePath: string, content: string): Promise<number> {
    if (this.sanitizer.isSensitiveFile(filePath)) {
      return 0;
    }

    const sanitized = this.sanitizer.sanitizeCode(content);
    const normalizedPath = filePath.replace(/\\/g, '/');

    // Remove existing chunks for this file before re-indexing
    this.chunks = this.chunks.filter((c) => c.filePath !== normalizedPath);

    const astSummary = this.astAnalyzer.analyzeAST(normalizedPath, sanitized);
    const imports = astSummary.modifiedDependencies ?? [];
    this.dependencyGraph.set(normalizedPath, imports);

    const lines = sanitized.split('\n');
    const step = Math.max(1, this.chunkLines - this.chunkOverlapLines);
    const rawChunks: Array<{ startLine: number; endLine: number; content: string }> = [];

    for (let start = 0; start < lines.length; start += step) {
      const end = Math.min(lines.length, start + this.chunkLines);
      const chunkContent = lines.slice(start, end).join('\n').trim();
      if (chunkContent.length > 0) {
        rawChunks.push({
          startLine: start + 1,
          endLine: end,
          content: chunkContent,
        });
      }
      if (end >= lines.length) break;
    }

    if (rawChunks.length === 0) {
      return 0;
    }

    const textsToEmbed = rawChunks.map(
      (rc) => `File: ${normalizedPath}\nImports: ${imports.join(', ')}\n${rc.content}`
    );
    const batchResult = await this.embeddingProvider.embedBatch(textsToEmbed);

    for (let i = 0; i < rawChunks.length; i++) {
      const rc = rawChunks[i];
      this.chunks.push({
        id: `${normalizedPath}:${rc.startLine}-${rc.endLine}`,
        filePath: normalizedPath,
        startLine: rc.startLine,
        endLine: rc.endLine,
        content: rc.content,
        imports,
        symbols: astSummary.referencedSymbols.slice(0, 15),
        vector: batchResult.embeddings[i].vector,
      });
    }

    return rawChunks.length;
  }

  /**
   * Indexes multiple in-memory files.
   */
  public async indexFiles(files: Array<{ filePath: string; content: string }>): Promise<{
    filesIndexed: number;
    chunksIndexed: number;
  }> {
    let filesIndexed = 0;
    let chunksIndexed = 0;

    for (const file of files) {
      const added = await this.indexFile(file.filePath, file.content);
      if (added > 0) {
        filesIndexed++;
        chunksIndexed += added;
      }
    }

    return { filesIndexed, chunksIndexed };
  }

  /**
   * Recursively scans and indexes source files in a workspace directory.
   */
  public async indexDirectory(
    rootDir: string,
    extensions: string[] = ['.ts', '.tsx', '.js', '.jsx', '.py', '.java', '.go', '.rs']
  ): Promise<{ filesIndexed: number; chunksIndexed: number }> {
    const files: Array<{ filePath: string; content: string }> = [];
    const skipDirs = new Set(['node_modules', 'dist', '.git', 'out', 'build', 'coverage']);

    const walk = (dir: string): void => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!skipDirs.has(entry.name)) {
            walk(fullPath);
          }
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (extensions.includes(ext) && !this.sanitizer.isSensitiveFile(fullPath)) {
            try {
              const content = fs.readFileSync(fullPath, 'utf8');
              const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
              files.push({ filePath: relPath, content });
            } catch {
              // Skip unreadable files
            }
          }
        }
      }
    };

    walk(rootDir);
    return this.indexFiles(files);
  }

  /**
   * Queries indexed chunks by cosine similarity.
   */
  public async queryContext(
    query: string,
    options?: { topK?: number; minSimilarity?: number }
  ): Promise<RetrievedChunk[]> {
    if (this.chunks.length === 0) {
      return [];
    }

    const topK = options?.topK ?? 5;
    const minSimilarity = options?.minSimilarity ?? 0.0;

    const queryEmbedding = await this.embeddingProvider.embed(query);

    const scored = this.chunks.map((chunk) => ({
      chunk,
      similarity: this.cosineSimilarity(queryEmbedding.vector, chunk.vector),
    }));

    return scored
      .filter((item) => item.similarity >= minSimilarity)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, topK)
      .map((item) => ({
        filePath: item.chunk.filePath,
        content: item.chunk.content,
        similarity: Number(item.similarity.toFixed(4)),
        startLine: item.chunk.startLine,
        endLine: item.chunk.endLine,
      }));
  }

  /**
   * Returns recorded cross-file import dependencies for a file.
   */
  public getDependencies(filePath: string): string[] {
    return this.dependencyGraph.get(filePath.replace(/\\/g, '/')) ?? [];
  }

  public getStats(): { totalFiles: number; totalChunks: number; dimensions: number } {
    const uniqueFiles = new Set(this.chunks.map((c) => c.filePath));
    return {
      totalFiles: uniqueFiles.size,
      totalChunks: this.chunks.length,
      dimensions: this.embeddingProvider.getDimensions(),
    };
  }

  /**
   * Exports the vector index encrypted at rest via AES-256-GCM.
   */
  public exportEncrypted(passphrase: string): EncryptedPayload {
    const serialized = JSON.stringify({
      chunks: this.chunks,
      dependencies: Array.from(this.dependencyGraph.entries()),
    });
    return EnterpriseEncryption.encrypt(serialized, passphrase);
  }

  /**
   * Restores the vector index from an AES-256-GCM encrypted snapshot.
   */
  public importEncrypted(payload: EncryptedPayload, passphrase: string): void {
    const plaintext = EnterpriseEncryption.decrypt(payload, passphrase);
    const data = JSON.parse(plaintext) as {
      chunks: IndexedChunk[];
      dependencies: Array<[string, string[]]>;
    };
    this.chunks = data.chunks ?? [];
    this.dependencyGraph = new Map(data.dependencies ?? []);
  }

  public clear(): void {
    this.chunks = [];
    this.dependencyGraph.clear();
  }

  private cosineSimilarity(a: number[], b: number[]): number {
    const len = Math.min(a.length, b.length);
    let dot = 0;
    let magA = 0;
    let magB = 0;

    for (let i = 0; i < len; i++) {
      dot += a[i] * b[i];
      magA += a[i] * a[i];
      magB += b[i] * b[i];
    }

    const denom = Math.sqrt(magA) * Math.sqrt(magB);
    return denom === 0 ? 0 : dot / denom;
  }
}
