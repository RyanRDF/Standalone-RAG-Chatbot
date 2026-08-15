# Future Improvement Ideas

Dokumen ini berisi kandidat pengembangan untuk menjaga Standalone RAG Chatbot tetap relevan, akurat, aman, dan mudah dioperasikan. Urutan prioritas didasarkan pada dampak terhadap kualitas jawaban, pengalaman pengguna, risiko produksi, dan biaya implementasi—bukan sekadar mengikuti hype.

Terakhir diperbarui: 15 Agustus 2026

## Kondisi saat ini

Fondasi proyek sudah modern dan tidak memerlukan rewrite besar:

- Next.js 16, React 19, TypeScript, dan Vercel AI SDK.
- OpenAI Responses API dan structured output berbasis schema.
- PostgreSQL 17, pgvector, HNSW, full-text search, dan weighted RRF.
- Ingestion terpisah melalui worker, Docling/OCR, chunking terstruktur, serta ekstraksi gambar dan tabel.
- Citation validation, exact cache, conversation retention, multi-provider, role-based admin, dan API client.
- OpenTelemetry dasar, usage tracking, evaluation playground, dan unanswered-question feedback loop.
- Baseline pada 15 Agustus 2026: TypeScript lulus, 37/37 test lulus, dan production build berhasil.

## Prinsip pengembangan

1. Akurasi dan grounding harus dibuktikan dengan evaluasi sebelum optimasi biaya.
2. Setiap perubahan model, prompt, chunking, atau retrieval harus dapat dibandingkan dengan baseline.
3. Fitur agentic hanya ditambahkan bila produk memang perlu melakukan aksi, bukan untuk knowledge Q&A biasa.
4. Provider independence dan self-hosted operation harus tetap dipertahankan.
5. Data dokumen, conversation, dan telemetry tidak boleh bocor melalui log atau layanan observability.

## P0 — Prioritas terdekat

### 1. Evaluation-driven development dan regression gate

Evaluation playground saat ini terutama memeriksa apakah bot menjawab, judul citation, keberadaan gambar, dan latency total. Tingkatkan menjadi evaluasi end-to-end yang dapat memisahkan masalah retrieval dari masalah generation.

Ide implementasi:

- Perluas evaluation case dengan:
  - `referenceAnswer`
  - `relevantChunkIds` atau `relevantSourceIds`
  - `requiredFacts`
  - `forbiddenClaims`
  - `expectedLocale`
  - `tags`, misalnya `ocr`, `table`, `follow-up`, `adversarial`, atau `no-answer`
- Ukur minimal:
  - context recall
  - context precision
  - MRR atau nDCG untuk ranking
  - citation correctness
  - answer groundedness
  - answer correctness
  - precision/recall untuk keputusan menjawab versus abstain
  - p50/p95 latency dan biaya per jawaban benar
- Simpan retrieval candidates, scores, selected evidence, model profile, prompt/pipeline version, dan knowledge generation untuk setiap run.
- Bentuk dataset dari pertanyaan produksi yang diberi feedback, unanswered queue, contoh kurasi admin, dan kasus adversarial.
- Tambahkan perbandingan baseline-versus-candidate sebelum model, prompt, atau retrieval configuration dipublikasikan.
- Jalankan evaluation suite di CI dan jadwal berkala. Gagalkan deployment jika metrik kritis turun melewati tolerance yang disepakati.

Definition of done:

- Regression dapat menunjukkan apakah kegagalan berasal dari retrieval, citation, grounding, language, atau generation.
- Perubahan model/prompt/retrieval tidak dapat dipublikasikan bila melewati regression threshold.
- Automated grader dikalibrasi secara berkala terhadap penilaian manusia.

### 2. True validated streaming

Endpoint SSE saat ini menunggu jawaban lengkap lalu memecah hasil menjadi potongan teks. Kontrak API sudah mendukung streaming, tetapi belum mengurangi time-to-first-token secara nyata.

Ide implementasi:

- Pisahkan pipeline menjadi fase eksplisit: authorization, moderation, rewrite, retrieval, rerank, generation, validation, persistence.
- Kirim event status ketika setiap fase benar-benar dimulai atau selesai.
- Gunakan streaming dari provider/AI SDK untuk generation.
- Jangan meneruskan token mentah yang belum tervalidasi. Pilihan yang lebih aman:
  - model menghasilkan unit jawaban kecil berisi teks dan citation IDs;
  - server memvalidasi citation IDs dan format setiap unit;
  - hanya unit valid yang diteruskan ke client.
- Jadikan event `finish` sebagai payload final dan authoritative untuk cache, citation, media, serta conversation persistence.
- Tangani abort signal ketika browser menutup koneksi agar generation dan query lanjutan dapat dibatalkan.
- Tambahkan heartbeat SSE untuk proxy yang memiliki idle timeout.
- Ukur `time_to_first_status_ms`, `time_to_first_text_ms`, retrieval latency, generation latency, total latency, dan tokens per second.

Definition of done:

- Pengguna menerima teks valid pertama sebelum seluruh generation selesai.
- Citation dan media pada event akhir selalu konsisten dengan teks yang ditampilkan.
- Disconnect client menghentikan pekerjaan yang tidak lagi dibutuhkan.

### 3. Adaptive retrieval dan second-stage reranking

Hybrid semantic + lexical RRF yang ada sudah merupakan baseline kuat. Peningkatan berikutnya sebaiknya difokuskan pada precision dan routing, bukan menambah lebih banyak evidence secara buta.

Target pipeline:

```text
query classification/rewrite
        -> semantic + lexical candidates
        -> metadata/security filtering
        -> second-stage reranker
        -> diversification + neighbor expansion
        -> evidence budget
        -> grounded generation
```

Ide implementasi:

- Ambil sekitar 20–40 kandidat menggunakan pencarian semantic dan lexical yang sudah ada.
- Rerank kandidat dengan cross-encoder atau model ringan, kemudian pilih sekitar 6–8 evidence terbaik.
- Jalankan query rewrite atau multi-query hanya untuk query ambigu, follow-up, atau retrieval ber-confidence rendah.
- Tambahkan filter metadata untuk locale, category, date/freshness, department, audience, dan access scope.
- Gunakan adaptive threshold berdasarkan jenis query, bukan satu semantic threshold untuk semua query.
- Tambahkan freshness score untuk sumber yang sifatnya cepat berubah.
- Evaluasi parameter RRF, reranker, threshold, jumlah kandidat, dan evidence budget menggunakan dataset yang sama.
- Siapkan shadow re-index dan index per dimensi sebelum mengganti embedding model. HNSW saat ini dioptimalkan khusus untuk embedding 1536 dimensi.

Definition of done:

- Context recall tidak turun, sedangkan context precision dan citation correctness meningkat terhadap baseline.
- Penambahan latency dan biaya reranker memiliki batas yang terukur.
- Penggantian embedding profile dapat dilakukan tanpa downtime atau mencampur vector yang tidak kompatibel.

## P1 — Daya saing produk dan kesiapan produksi

### 4. Capability-based model policy dan routing

Jangan hanya mengganti default model dengan model terbaru. Jadikan pemilihan model sebuah policy yang dapat dievaluasi dan dipublikasikan.

Ide implementasi:

- Model kecil/cepat untuk rewrite, classification, dan kebutuhan sederhana.
- Model balanced sebagai default answer model.
- Optional stronger fallback hanya untuk kasus sulit yang terdeteksi, misalnya structured output gagal, evidence kompleks, atau validation tidak meyakinkan.
- Admin profile untuk mode `economy`, `balanced`, dan `quality` dengan batas biaya dan latency.
- Model snapshot/pinning agar perilaku produksi lebih stabil.
- A/B test dan canary rollout sebelum mengganti model aktif.
- Catat model, provider, profile, pipeline version, dan estimated cost pada evaluation run dan trace.
- Jangan mengaktifkan fallback mahal secara otomatis tanpa bukti peningkatan dari eval.

### 5. Live knowledge connectors dan incremental ingestion

Upload manual cocok untuk versi awal, tetapi knowledge base modern perlu menjaga freshness tanpa re-upload manual.

Kandidat sumber:

- Google Drive
- SharePoint/OneDrive
- Notion
- S3-compatible storage
- website/sitemap
- database atau internal API

Kemampuan yang diperlukan:

- webhook dan scheduled sync
- checksum/diff agar hanya konten berubah yang diproses ulang
- deteksi rename dan deletion
- retry, dead-letter handling, dan sync status
- source freshness timestamp pada dashboard dan citation
- propagation dari source permissions/ACL ke retrieval filter
- review/publish workflow tetap dipertahankan untuk sumber sensitif

### 6. End-to-end observability dan SLO

OpenTelemetry sudah diregistrasikan, tetapi perlu span dan metrik yang mengikuti seluruh RAG pipeline.

Tambahkan:

- trace/span untuk auth, moderation, rewrite, embedding, semantic query, lexical query, reranking, generation, validation, cache, dan persistence
- request ID yang konsisten dari API sampai provider dan database
- cache hit ratio, no-answer rate, fallback rate, invalid citation rate, feedback score, dan ingestion failure rate
- p50/p95/p99 latency per pipeline stage
- token dan estimated cost per provider/model/client
- alert untuk error spike, latency regression, worker backlog, stale knowledge, dan evaluation regression
- content redaction serta configurable sampling; jangan mengirim prompt, document text, token, atau PII secara default

SLO awal yang dapat diuji:

- availability API chat
- p95 latency untuk cache hit dan non-cache response
- ingestion completion time
- retrieval precision/recall minimum
- maximum invalid citation rate

### 7. Security, abuse prevention, dan supply-chain hardening

Guardrail dan grounding envelope sudah baik, tetapi red-team harus mencakup user input sekaligus isi dokumen yang tidak dipercaya.

Ide implementasi:

- Adversarial suite untuk direct dan indirect prompt injection.
- Deteksi/sanitasi instruksi tersembunyi pada dokumen, OCR, metadata, link, dan caption.
- Trust label per source dan audit trail untuk ingestion/publish.
- Privacy-preserving abuse identifier per user/session ketika provider mendukungnya.
- Output validation untuk URL, Markdown, citation, media, dan file download tetap dijaga sebagai server responsibility.
- Worker container berjalan sebagai non-root.
- Pisahkan liveness dan readiness; health check mencakup database, worker heartbeat, storage, serta Docling readiness.
- Tambahkan CI untuk lint, test, build, migration validation, dependency audit, secret scanning, SBOM, dan container image scanning.
- Pin container image dengan digest untuk production release yang reproducible.
- Review vulnerability dependency tanpa menggunakan automatic force-fix yang menghasilkan breaking downgrade.

Catatan audit 15 Agustus 2026:

- `npm audit --omit=dev` melaporkan empat vulnerability moderate terkait `esbuild` transitif melalui tooling Drizzle.
- Saran `npm audit fix --force` tidak boleh digunakan langsung karena menawarkan perubahan breaking.
- Upgrade dependency dan lockfile perlu diuji melalui lint, unit test, build, migration test, dan container build.

## P2 — Opsional berdasarkan arah produk

### 8. Multimodal dan layout-aware retrieval

Saat ini gambar terutama dibuat searchable melalui caption/OCR/vision description. Untuk dokumen yang banyak berisi chart, tabel, diagram, atau formulir:

- simpan page render dan region/bounding box yang terhubung dengan chunk
- buat representation khusus untuk tabel dan figure
- pertimbangkan multimodal embedding atau multimodal reranker
- tampilkan citation preview langsung ke area halaman yang mendukung jawaban
- evaluasi pertanyaan chart/table secara terpisah karena biayanya lebih tinggi

### 9. Multi-tenancy dan document-level authorization

Saat ini satu deployment mewakili satu bot. Tambahkan ini hanya bila produk akan menjadi SaaS atau melayani banyak knowledge domain dalam satu deployment.

Kebutuhan minimum:

- `tenant_id` pada seluruh entitas relevan
- row-level/access-scope filter sebelum semantic maupun lexical search
- tenant-specific configuration, provider, cache, rate limit, retention, dan encryption boundary
- audit dan export/delete data per tenant
- automated test yang memastikan tidak ada cross-tenant retrieval

Jika penggunaannya tetap single-bot/internal, pertahankan arsitektur sekarang karena lebih sederhana dan aman.

### 10. Guarded tools, MCP, dan agentic actions

Tambahkan tool calling hanya bila chatbot perlu melakukan aksi, misalnya:

- memeriksa status pesanan
- membuat tiket dukungan
- menjadwalkan pertemuan
- membaca data real-time dari sistem internal

Setiap tool harus memiliki schema ketat, permission check, timeout, idempotency key, audit log, dan human confirmation untuk aksi berdampak. Knowledge Q&A biasa harus tetap memakai jalur RAG deterministik tanpa agent loop.

### 11. Voice dan realtime interface

Voice dapat dipertimbangkan untuk kiosk, customer support, accessibility, atau mobile hands-free. Jangan diprioritaskan bila mayoritas penggunaan tetap berupa pencarian dokumen berbasis teks.

Kebutuhan tambahan:

- speech interruption dan turn detection
- transcript retention policy
- latency budget end-to-end
- citation/media presentation yang tetap dapat diperiksa setelah percakapan suara
- fallback ke text interface

## Urutan implementasi yang disarankan

### Fase 1 — Measurement foundation

1. Perluas evaluation schema dan metrics.
2. Tambahkan trace/span per pipeline stage.
3. Bentuk regression dataset dari feedback dan unanswered queue.
4. Tambahkan CI quality gate.

### Fase 2 — Quality dan UX

1. Implementasikan reranker sebagai feature flag.
2. Bandingkan baseline dan candidate menggunakan evaluation suite.
3. Implementasikan true validated streaming dan abort handling.
4. Tambahkan model policy serta A/B evaluation.

### Fase 3 — Production maturity

1. Worker non-root, readiness/liveness, dependency scanning, dan SBOM.
2. Dashboard SLO, alerting, cost, dan quality metrics.
3. Incremental connector pertama berdasarkan kebutuhan pengguna tertinggi.

### Fase 4 — Product expansion

Pilih hanya fitur yang didukung use case nyata: multimodal retrieval lanjutan, multi-tenancy, tools/MCP, atau voice.

## Kandidat tiga pekerjaan pertama

Jika kapasitas hanya cukup untuk tiga improvement, kerjakan:

1. Evaluation regression yang mengukur retrieval, grounding, dan citation.
2. True validated streaming beserta TTFT dan abort handling.
3. Adaptive retrieval dengan second-stage reranking.

Ketiganya memberi peningkatan kualitas dan UX paling besar tanpa mengganti arsitektur utama.

## Referensi

- [OpenAI Evaluation best practices](https://developers.openai.com/api/docs/guides/evaluation-best-practices)
- [OpenAI Streaming API responses](https://developers.openai.com/api/docs/guides/streaming-responses)
- [OpenAI Retrieval guide](https://developers.openai.com/api/docs/guides/retrieval)
- [OpenAI Model selection](https://developers.openai.com/api/docs/guides/model-selection)
- [OpenAI Safety best practices](https://developers.openai.com/api/docs/guides/safety-best-practices)
