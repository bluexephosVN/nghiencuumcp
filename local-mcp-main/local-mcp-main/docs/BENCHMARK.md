# Latency benchmark

Before/after comparison for the latency optimization work (`d8adad9` → `c6ff319`: fast startup with V8 compile cache & lazy transport imports, pre-warmed PowerShell pool on Windows, concurrent filesystem/search tools, streaming line counting, compact JSON responses, HTTP tuning & root route fixes, embedded host summary in `tools/list`, and memoized capabilities / static `system_info`).

Reproduce the core suite on your machine with:

```bash
npm run build && node scripts/bench.mjs --iterations 30
```

## Methodology

- **Compared commits:** `d8adad9` (before `perf/latency-optimizations`, built in a detached temporary `git worktree` sharing the same `node_modules`) vs. `c6ff319` (`main` after merge).
- **Workload:** 25 iterations per tool over both **stdio** and **Streamable HTTP** (`--no-auth`, loopback, `MCP_LOG_REQUESTS=false`) against the same repository root.
- **Pacing:** `run_command` calls are spaced `400 ms` apart on Windows (`--shell-gap`, simulating an agent thinking between calls so the replacement PowerShell warms up) and `50 ms` on POSIX. HTTP runs wait `300 ms` after startup so the `200 ms` background capability pre-warm settles (matching a live background server).
- **Startup metrics:** `--version` and raw `stdio cold start → initialize` are each measured as the median (`p50`) of 5 spawns; the in-suite `cold start → initialize` row also includes the MCP SDK client's own startup.
- **Payload size (`bytes`):** Serialized size of the MCP `result.content` (or `tools` array for `tools/list`) received by the client.

**Test environments (2026-12-10 / 2026-12-11):**
- **Windows 11:** Intel Core i5-13420H (12 threads), Node.js `v24.14.0`
- **WSL2 Ubuntu:** Linux `6.6.87.2-microsoft-standard-WSL2` (ext4), Node.js `v26.13.0`
- **macOS 15.8.3:** Apple M1 Pro (`arm64`), Node.js `v26.4.0`

---

## Cross-platform summary (`d8adad9` → `c6ff319`)

| Metric | Windows 11 | WSL2 Ubuntu | macOS M1 Pro |
| :--- | :--- | :--- | :--- |
| CLI `--version` (`p50`) | 455.30 → **71.28 ms** (**6.4×**) | 208.24 → **27.70 ms** (**7.5×**) | 143.46 → **35.77 ms** (**4.0×**) |
| Raw `stdio` cold start → `initialize` (`p50`) | 461.67 → **306.55 ms** (**−34%**) | 238.14 → **122.16 ms** (**−49%**) | 147.05 → **102.05 ms** (**−31%**) |
| `run_command` `p50` (stdio / HTTP) | 344.45 / 347.77 → **39.59 / 45.00 ms** (**8.7× / 7.7×**) | 4.43 / 6.32 → **4.38 / 6.52 ms** *(bash)* | 8.15 / 5.48 → **8.09 / 12.06 ms** *(bash)* |
| `get_platform_info` first call — HTTP | 35.62 → **3.64 ms** (**9.8×**) | 153.64 → **4.44 ms** (**34.6×**) | 4.08 → **2.65 ms** (**1.5×**) |
| `get_platform_info` `p50` — stdio | 1.71 → **0.67 ms** (**2.6×**) | 1.39 → **0.44 ms** (**3.2×**) | 0.15 → **0.11 ms** (**1.4×**) |
| `system_info` `p50` — stdio | 0.70 → **0.33 ms** (**2.1×**) | 1.08 → **0.44 ms** (**2.5×**) | 0.12 → **0.10 ms** (**1.2×**) |
| `grep(match)` `p50` (stdio / HTTP) | 70.86 / 65.67 → **21.22 / 25.19 ms** (**3.3× / 2.6×**) | 35.97 / 28.56 → **11.70 / 12.64 ms** (**3.1× / 2.3×**) | 21.98 / 24.18 → **10.38 / 12.41 ms** (**2.1× / 1.9×**) |
| `grep(no-match)` `p50` (stdio / HTTP) | 60.12 / 60.77 → **20.23 / 23.39 ms** (**3.0× / 2.6×**) | 27.45 / 28.37 → **9.43 / 11.45 ms** (**2.9× / 2.5×**) | 21.48 / 23.69 → **9.42 / 11.53 ms** (**2.3× / 2.1×**) |
| `directory_tree` `p50` (stdio / HTTP) | 4.87 / 6.62 → **1.73 / 3.64 ms** (**2.8× / 1.8×**) | 4.11 / 5.06 → **1.84 / 3.72 ms** (**2.2× / 1.4×**) | 0.66 / 3.01 → **0.47 / 2.55 ms** (**1.4× / 1.2×**) |
| `read_multiple_files` `p50` — stdio | 4.65 → **2.20 ms** (**2.1×**) | 2.28 → **1.32 ms** (**1.7×**) | 0.69 → **0.64 ms** (**1.1×**) |
| `directory_tree` payload size | 4,588 → **2,469 B** (**−46%**) | 4,572 → **2,453 B** (**−46%**) | 4,571 → **2,452 B** (**−46%**) |
| `list_directory` payload size | 2,636 → **1,799 B** (**−32%**) | 2,630 → **1,793 B** (**−32%**) | 2,626 → **1,789 B** (**−32%**) |
| `get_platform_info` payload size | 1,897 → **1,511 B** (**−20%**) | 2,101 → **1,590 B** (**−24%**) | 1,477 → **1,092 B** (**−26%**) |
| `grep(match)` payload size | 13,872 → **11,150 B** (**−20%**) | 13,861 → **11,139 B** (**−20%**) | 22,784 → **18,814 B** (**−17%**) |

---

## 1. Windows 11 (Intel Core i5-13420H, Node.js v24.14.0, 25 iterations)

### stdio

| op | Before `p50` (ms) | After `p50` (ms) | Change | Before → After `p95` (ms) | Bytes (Before → After) |
| :--- | ---: | ---: | :--- | ---: | ---: |
| cold start → initialize (SDK) | 511.35 | **318.75** | −37.7% (1.6×) | — | — |
| `tools/list` | 1.60 | **1.58** | −1.3% | 2.20 → 2.99 | 20,065 → 20,498 |
| `get_platform_info` | 1.71 | **0.67** | −60.8% (2.6×) | 2.70 → **2.07** | 1,897 → **1,511** |
| `system_info` | 0.70 | **0.33** | −52.9% (2.1×) | 1.97 → **0.62** | 654 → **572** |
| `read_file` | 1.18 | **1.08** | −8.5% | 1.48 → 1.78 | 2,412 → 2,412 |
| `read_file(ranged)` | 1.79 | 2.05 | +0.26 ms | 3.20 → 3.34 | 682 → 682 |
| `head_file` | 1.59 | 2.31 | +0.72 ms | 2.37 → 2.51 | 686 → 686 |
| `tail_file` | 1.45 | 2.39 | +0.94 ms | 2.21 → 3.32 | 1,022 → 1,022 |
| `file_info` | 1.77 | **1.43** | −19.2% | 2.98 → **2.19** | 705 → **589** |
| `list_directory` | 2.03 | **1.85** | −8.9% | 3.04 → **2.68** | 2,636 → **1,799** |
| `directory_tree` | 4.87 | **1.73** | −64.5% (2.8×) | 6.00 → **2.51** | 4,588 → **2,469** |
| `read_multiple_files` | 4.65 | **2.20** | −52.7% (2.1×) | 6.28 → **2.83** | 33,490 → 33,424 |
| `find_files` | 28.80 | **25.67** | −10.9% | 37.19 → **36.79** | 33,652 → **30,621** |
| `grep(match)` | 70.86 | **21.22** | −70.1% (3.3×) | 89.24 → **26.17** | 13,872 → **11,150** |
| `grep(no-match)` | 60.12 | **20.23** | −66.4% (3.0×) | 93.60 → **23.79** | 401 → **331** |
| `run_command` | 344.45 | **39.59** | −88.5% (8.7×) | 371.37 → **46.73** | 33 → 33 |

### Streamable HTTP

| op | Before `p50` (ms) | After `p50` (ms) | Change | Before → After `p95` (ms) | Bytes (Before → After) |
| :--- | ---: | ---: | :--- | ---: | ---: |
| cold start → initialize (SDK) | 586.38 | **551.55** | −5.9% | — | — |
| `tools/list` | 3.99 | 4.24 | +0.25 ms | 10.42 → **8.77** | 20,065 → 20,498 |
| `get_platform_info` *(first)* | *35.62* | ***3.64*** | *−89.8% (9.8×)* | — | — |
| `get_platform_info` | 3.34 | **2.60** | −22.2% | 4.39 → **3.93** | 1,896 → **1,510** |
| `system_info` | 3.13 | **2.30** | −26.5% | 4.65 → **2.77** | 654 → **572** |
| `read_file` | 2.90 | 3.31 | +0.41 ms | 3.41 → 4.45 | 2,412 → 2,412 |
| `read_file(ranged)` | 3.71 | **3.12** | −15.9% | 5.73 → **4.52** | 682 → 682 |
| `head_file` | 3.43 | **3.42** | −0.3% | 4.12 → **3.83** | 686 → 686 |
| `tail_file` | 3.59 | 3.98 | +0.39 ms | 4.37 → **4.33** | 1,022 → 1,022 |
| `file_info` | 2.64 | 3.45 | +0.81 ms | 2.89 → 3.95 | 705 → **589** |
| `list_directory` | 4.10 | **2.74** | −33.2% (1.5×) | 4.59 → **4.34** | 2,636 → **1,799** |
| `directory_tree` | 6.62 | **3.64** | −45.0% (1.8×) | 8.08 → **4.56** | 4,588 → **2,469** |
| `read_multiple_files` | 4.70 | **4.11** | −12.6% | 5.74 → **4.90** | 33,490 → 33,424 |
| `find_files` | 23.02 | 35.46 | *(min: 17.40 → 17.14)* | 29.02 → 44.47 | 33,652 → **30,621** |
| `grep(match)` | 65.67 | **25.19** | −61.6% (2.6×) | 95.72 → **27.70** | 13,872 → **11,150** |
| `grep(no-match)` | 60.77 | **23.39** | −61.5% (2.6×) | 100.84 → **26.49** | 401 → **331** |
| `run_command` | 347.77 | **45.00** | −87.1% (7.7×) | 375.28 → **53.58** | 33 → 33 |

---

## 2. WSL2 Ubuntu (Linux 6.6.87.2-microsoft-standard-WSL2, Node.js v26.13.0, 25 iterations)

### stdio

| op | Before `p50` (ms) | After `p50` (ms) | Change | Before → After `p95` (ms) | Bytes (Before → After) |
| :--- | ---: | ---: | :--- | ---: | ---: |
| cold start → initialize (SDK) | 243.65 | **130.03** | −46.6% (1.9×) | — | — |
| `tools/list` | 2.86 | **1.48** | −48.3% (1.9×) | 10.45 → **2.56** | 20,065 → 20,424 |
| `get_platform_info` | 1.39 | **0.44** | −68.3% (3.2×) | 2.22 → **0.85** | 2,101 → **1,590** |
| `system_info` | 1.08 | **0.44** | −59.3% (2.5×) | 1.77 → **0.93** | 586 → **504** |
| `read_file` | 0.90 | **0.76** | −15.6% | 1.60 → 2.01 | 2,270 → 2,270 |
| `read_file(ranged)` | 2.21 | **1.57** | −29.0% | 6.98 → **2.37** | 682 → 682 |
| `head_file` | 1.45 | **1.23** | −15.2% | 2.60 → **2.11** | 686 → 686 |
| `tail_file` | 2.01 | **1.23** | −38.8% | 2.60 → **2.07** | 1,022 → 1,022 |
| `file_info` | 1.07 | 1.17 | +0.10 ms | 2.03 → **1.87** | 663 → **547** |
| `list_directory` | 2.05 | **1.33** | −35.1% | 3.60 → **2.17** | 2,630 → **1,793** |
| `directory_tree` | 4.11 | **1.84** | −55.2% (2.2×) | 5.94 → **3.51** | 4,572 → **2,453** |
| `read_multiple_files` | 2.28 | **1.32** | −42.1% (1.7×) | 3.38 → **1.58** | 31,271 → 31,205 |
| `find_files` | 14.74 | **11.87** | −19.5% | 19.51 → **14.45** | 33,641 → **30,610** |
| `grep(match)` | 35.97 | **11.70** | −67.5% (3.1×) | 39.68 → **12.63** | 13,861 → **11,139** |
| `grep(no-match)` | 27.45 | **9.43** | −65.6% (2.9×) | 35.02 → **10.80** | 390 → **320** |
| `run_command` | 4.43 | **4.38** | −1.1% | 5.61 → 5.83 | 31 → 31 |

### Streamable HTTP

| op | Before `p50` (ms) | After `p50` (ms) | Change | Before → After `p95` (ms) | Bytes (Before → After) |
| :--- | ---: | ---: | :--- | ---: | ---: |
| cold start → initialize (SDK) | 294.72 | **266.84** | −9.5% | — | — |
| `tools/list` | 4.20 | **3.96** | −5.7% | 6.33 → **5.76** | 20,065 → 20,424 |
| `get_platform_info` *(first)* | *153.64* | ***4.44*** | *−97.1% (34.6×)* | — | — |
| `get_platform_info` | 3.07 | **2.81** | −8.5% | 4.12 → 4.28 | 2,100 → **1,589** |
| `system_info` | 3.14 | **2.65** | −15.6% | 3.69 → 3.87 | 586 → **504** |
| `read_file` | 2.85 | 2.95 | +0.10 ms | 3.93 → 4.34 | 2,270 → 2,270 |
| `read_file(ranged)` | 3.57 | **3.26** | −8.7% | 5.51 → **4.15** | 682 → 682 |
| `head_file` | 3.29 | 3.35 | +0.06 ms | 4.14 → 5.03 | 686 → 686 |
| `tail_file` | 3.37 | 3.73 | +0.36 ms | 5.26 → **4.80** | 1,022 → 1,022 |
| `file_info` | 2.90 | 3.78 | +0.88 ms | 3.94 → 4.66 | 663 → **547** |
| `list_directory` | 3.87 | **3.08** | −20.4% | 4.95 → **4.70** | 2,630 → **1,793** |
| `directory_tree` | 5.06 | **3.72** | −26.5% | 6.26 → **4.70** | 4,572 → **2,453** |
| `read_multiple_files` | 4.09 | **3.54** | −13.4% | 4.96 → **4.20** | 31,271 → 31,205 |
| `find_files` | 14.41 | 16.08 | *(min: 12.44 → 12.73)* | 17.47 → 26.95 | 33,641 → **30,610** |
| `grep(match)` | 28.56 | **12.64** | −55.7% (2.3×) | 32.07 → **15.62** | 13,861 → **11,139** |
| `grep(no-match)` | 28.37 | **11.45** | −59.6% (2.5×) | 37.45 → **12.97** | 390 → **320** |
| `run_command` | 6.32 | 6.52 | +0.20 ms | 7.23 → 7.59 | 31 → 31 |

---

## 3. macOS 15.8.3 (Apple M1 Pro, arm64, Node.js v26.4.0, 25 iterations)

### stdio

| op | Before `p50` (ms) | After `p50` (ms) | Change | Before → After `p95` (ms) | Bytes (Before → After) |
| :--- | ---: | ---: | :--- | ---: | ---: |
| cold start → initialize (SDK) | 152.04 | **106.81** | −29.7% (1.4×) | — | — |
| `tools/list` | 1.14 | **1.13** | −0.9% | 1.69 → 1.75 | 19,272 → 19,595 |
| `get_platform_info` | 0.15 | **0.11** | −26.7% (1.4×) | 0.26 → **0.20** | 1,477 → **1,092** |
| `system_info` | 0.12 | **0.10** | −16.7% (1.2×) | 0.17 → **0.14** | 532 → **450** |
| `read_file` | 0.22 | **0.22** | 0.0% | 0.31 → 0.37 | 2,269 → 2,269 |
| `read_file(ranged)` | 0.50 | 0.52 | +0.02 ms | 0.74 → **0.71** | 681 → 681 |
| `head_file` | 0.46 | 0.49 | +0.03 ms | 0.69 → **0.62** | 685 → 685 |
| `tail_file` | 0.48 | **0.43** | −10.4% | 0.59 → 0.62 | 1,018 → 1,018 |
| `file_info` | 0.32 | 0.38 | +0.06 ms | 0.57 → **0.55** | 662 → **546** |
| `list_directory` | 0.42 | **0.33** | −21.4% | 0.55 → **0.47** | 2,626 → **1,789** |
| `directory_tree` | 0.66 | **0.47** | −28.8% (1.4×) | 0.99 → **0.64** | 4,571 → **2,452** |
| `read_multiple_files` | 0.69 | **0.64** | −7.2% | 0.80 → **0.78** | 31,267 → 31,201 |
| `find_files` | 6.18 | 6.38 | +0.20 ms | 7.17 → 7.38 | 40,664 → **37,633** |
| `grep(match)` | 21.98 | **10.38** | −52.8% (2.1×) | 23.57 → **11.64** | 22,784 → **18,814** |
| `grep(no-match)` | 21.48 | **9.42** | −56.1% (2.3×) | 22.00 → **9.95** | 389 → **319** |
| `run_command` | 8.15 | **8.09** | −0.7% | 11.59 → **10.29** | 31 → 31 |

### Streamable HTTP

| op | Before `p50` (ms) | After `p50` (ms) | Change | Before → After `p95` (ms) | Bytes (Before → After) |
| :--- | ---: | ---: | :--- | ---: | ---: |
| cold start → initialize (SDK) | 219.97 | **197.80** | −10.1% | — | — |
| `tools/list` | 3.82 | 3.87 | +0.05 ms | 6.43 → **6.33** | 19,272 → 19,595 |
| `get_platform_info` *(first)* | *4.08* | ***2.65*** | *−35.0% (1.5×)* | — | — |
| `get_platform_info` | 2.28 | 2.32 | +0.04 ms | 2.93 → **2.65** | 1,476 → **1,091** |
| `system_info` | 2.14 | 2.18 | +0.04 ms | 2.32 → 2.35 | 532 → **448** |
| `read_file` | 2.31 | 2.32 | +0.01 ms | 2.49 → 2.49 | 2,269 → 2,269 |
| `read_file(ranged)` | 2.75 | **2.64** | −4.0% | 3.25 → 3.27 | 681 → 681 |
| `head_file` | 2.24 | 2.53 | +0.29 ms | 3.16 → **3.07** | 685 → 685 |
| `tail_file` | 2.72 | **2.64** | −2.9% | 2.93 → **2.86** | 1,018 → 1,018 |
| `file_info` | 2.28 | 2.60 | +0.32 ms | 2.63 → 2.77 | 662 → **546** |
| `list_directory` | 2.63 | **2.32** | −11.8% | 2.75 → 3.02 | 2,626 → **1,789** |
| `directory_tree` | 3.01 | **2.55** | −15.3% | 3.28 → **2.74** | 4,571 → **2,452** |
| `read_multiple_files` | 2.95 | **2.81** | −4.7% | 3.49 → **3.33** | 31,267 → 31,201 |
| `find_files` | 8.14 | 8.53 | +0.39 ms | 10.78 → 10.98 | 40,664 → **37,633** |
| `grep(match)` | 24.18 | **12.41** | −48.7% (1.9×) | 25.59 → **13.10** | 22,784 → **18,814** |
| `grep(no-match)` | 23.69 | **11.53** | −51.3% (2.1×) | 32.11 → **12.55** | 389 → **319** |
| `run_command` | 5.48 | 12.06 | *(min: 4.77 → 5.23)* | 12.98 → 17.39 | 31 → 31 |

---

## Notes

- **Pre-warmed PowerShell (Windows only):** Helps when there is a short pause between commands (like an agent thinking between tool calls). Back-to-back calls with no gap or parallel bursts fall back to spawning a fresh PowerShell (~230–340 ms). Disable with `MCP_SHELL_PREWARM=0`.
- **Background capability pre-warm (HTTP mode):** Largest impact on WSL2 (`153.64 → 4.44 ms`, **34.6× faster** on the first `get_platform_info` call) because probing `PATH` entries under `/mnt/c/...` crosses the 9P filesystem bridge; also cuts Windows first-call latency by **9.8×** (`35.62 → 3.64 ms`). Pass `refresh: true` to `get_platform_info` after installing new CLI tools.
- **Embedded host summary in `tools/list`:** Adds only ~320–430 bytes (~2%) to `tools/list`, letting web clients that ignore `initialize.instructions` see the host OS, default shell, home directory, and allowed roots immediately — eliminating a ~1.5–4 s initial `get_platform_info` LLM + network round trip.
- **HTTP over tunnels vs. loopback:** Loopback HTTP adds ~1–2 ms over stdio. Real-world tunnel gains come from 65 s `keepAliveTimeout` (TCP/TLS reuse across Cloudflare Tunnel / proxies), 24 h CORS preflight caching, auth-before-body-parsing, and unified `GET /` + `DELETE /` Streamable HTTP handling (preventing leaked legacy SSE sessions).
- **Small-file noise & `find_files`:** Sub-4 ms file reads (`read_file`, `head_file`, `tail_file`, `file_info`) on `package-lock.json` (~100 KB) sit inside ±0.5–1 ms OS scheduling noise; raw-byte line counting and the O(1) ring buffer mainly pay off on multi-megabyte logs. `find_files` still walks `node_modules` by design, so only its JSON payload shrinks (−9%).
- **macOS `grep(match)` / `find_files` byte totals:** The macOS checkout contains an extra local subdirectory (`local-mcp-server/`), so absolute match bytes are larger than on Windows/WSL2, while before and after were measured against the exact same directory tree.
