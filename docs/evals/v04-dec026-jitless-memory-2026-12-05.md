# Reduced JITless observation — incomplete

The retained observation compares one JIT then one JITless arm on Linux arm64 Node24.19, identical size64 bundle, independent real entry/destination and owner/requester processes, native original-parameter identity KDF, native encrypted in-memory LocalStore, and OpenSSL fixture blind signer. No forced GC. The evaluator/controller remains JIT-enabled. Source/archive hashes in the receipt describe the actually measured source, not the later repair.

Both arms completed real init/unlock, policy/import, and two private search HTTP200 responses. Both then failed in the old runner's `evidence.filter`: the current relay returns a versioned cursor batch rather than an array. Neither performed the admission-evidence assertion, postsearch checkpoint or lock/reunlock. Thus these are incomplete observations, neither a JITless incompatibility nor a completed behavior pass. No OOM was observed. The repair uses the existing strict IntegratedEvidenceJournal (17 existing positive/negative controls pass); it has not been rerun on Linux. An initial attempt to execute those Vitest controls with node:test failed due to the wrong runner; the proper Vitest invocation passed.

Configured checkpoint bytes (not per-phase peaks):

| Role | JIT RSS | JITless RSS | JIT anonymous resident | JITless anonymous resident | JIT file mapping RSS | JITless file mapping RSS |
|---|---:|---:|---:|---:|---:|---:|
| entry | 81,510,400 | 68,538,368 | 30,777,344 | 24,997,888 | 50,999,296 | 43,810,816 |
| destination | 79,851,520 | 68,599,808 | 29,110,272 | 25,059,328 | 51,007,488 | 43,810,816 |
| owner | 87,556,096 | 72,867,840 | 35,319,808 | 27,848,704 | 52,518,912 | 45,305,856 |
| requester | 87,867,392 | 73,297,920 | 35,627,008 | 28,299,264 | 52,523,008 | 45,285,376 |

Desktop RSS saving is about14.6MB each: roughly7.2MB less resident file mapping plus7.3–7.5MB less anonymous resident. These orthogonal smaps partitions do not identify a particular OpenSSL allocator or linked library. V8 heap/external/arrayBuffer figures in the receipt overlap these mapping measures and must not be added or subtracted as independent memory buckets. PSS is retained but the gate uses aggregate RSS, including shared pages charged to each process.

Conditional configured 3entry+5destination+8owner+8requester, using matching proc-stat samples, is2,031,702,016B JIT versus1,712,451,584B JITless, excluding real parent and any later workload growth. The reduced total high-water (including driving controller) was592,510,976B versus564,109,312B; max sample gaps67.8/66.9ms. This is not a measured24-worker run, a hard peak bound or a qualification result. The actual0185 six observed1,343,287,296B across13 members at setup; its conditional active content deficit22,304,256B/desktop cannot be replaced by this earlier configured checkpoint.

Owner/requester search API elapsed was379.77/511.33ms JIT versus716.52/548.53ms JITless. These single observations do not establish latency percentiles. The raw retained JSON contains all phase checkpoints, process memory reports and mappings; failed arms did not retain a full charged arm duration. No timings are backfilled.

JITless is a plausible structural candidate because it reduces active resident code as well as anonymous memory while retaining independent real processes and existing cryptography; the bounded six must measure its actual work/latency/aggregate effects. Removing diagnostic buffering alone (observed final heap about24MB and serialized events0.5–4.9MB/desktop in0185) cannot credibly explain the entire22.3MB deficit. No new custom runtime, crypto implementation, altered RSS denominator, pooled identity or production default is proposed.
