# KV replacement audit

Recorded on **2026-10-02** against the public `staccs` Hugging Face repositories and reachable history of `AnOversizedMooseWithSocks/leCore`. These are independent inference experiments, separate from the OpenCode prompt-retrieval benchmarks. The fork's current leCore adapter does not replace the provider's attention implementation.

## What actually removed KV

[`holo-llm-hrr-attention/hrr_swap.py`](https://huggingface.co/staccs/holo-llm-hrr-attention/blob/74f9e6d2ccc5d87a4208f50c87f15701ce161089/hrr_swap.py#L76) replaces every loaded Qwen2 attention module with `HRRQwenAttention`. Q/K/V/O projection objects survive the replacement. The wrapper ignores `past_key_values` (lines 47–48), computes gated HRR attention, and returns no attention cache (line 73). [`distill_cloud.py:42–44`](https://huggingface.co/staccs/holo-llm-hrr-attention/blob/74f9e6d2ccc5d87a4208f50c87f15701ce161089/distill_cloud.py#L42) loads a Qwen2.5-1.5B student, then applies this surgery.

`independent_swap_results.json` records execution of that exact public code on a small **random-initialized Qwen2 architecture**, with all three attention layers replaced:

| Measurement | Before replacement | After replacement |
|---|---:|---:|
| Actual KV tensor bytes at 64 tokens | 49,152 | 0 |
| KV bytes at 8 / 64 / 256 tokens | — | 0 / 0 / 0 |
| Cache sequence length | 64 | 0 |
| Logits finite | Yes | Yes |

This establishes the replacement mechanism; it does not evaluate pretrained Qwen quality. The historical JSON key `all_pretrained_projection_objects_preserved` means that the **original projection objects** were preserved; this experiment's weights were random, not pretrained.

**Nil KV is not automatically carried-state decode.** The published wrapper has no persistent HRR state between calls. Supplying one continuation token with its empty cache differs from evaluating the entire nine-token prefix by a maximum logit error of **0.552583**. The [published sampling loop](https://huggingface.co/staccs/holo-llm-hrr-attention/blob/74f9e6d2ccc5d87a4208f50c87f15701ce161089/distill_cloud.py#L142) resends the growing prefix. Its scan also materializes sequence-sized intermediate activations. Eliminating stored KV therefore does not prove constant total request memory or constant incremental decode cost.

## Trained inference with carried state

`independent_streaming_results.json` uses the real **834,976-parameter trained GPT2 HRR checkpoint** (3,401,730 bytes), with a single-token recurrence reconstructed from the public [footprint benchmark](https://huggingface.co/staccs/lecore-hrr-gpt2/blob/b6d32598a859f14b023a39f18b60673fcb6ce737/bench_footprint.py#L80). It is not a random-state footprint calculation.

| Characters genuinely absorbed | Recurrent state bytes | Process RSS bytes |
|---:|---:|---:|
| 256 | 3,264 | 356,417,536 |
| 1,024 | 3,264 | 356,417,536 |
| 4,096 | 3,264 | 356,417,536 |
| 16,384 | 3,264 | 356,417,536 |

All sampled states/logits stayed finite. Streaming logits matched the original full forward at lengths **1, 8, 32 and 64**, with maximum error **4.53e-6**. The recorded sample is Shakespeare-shaped text, not a coding/chat assistant. RSS is process memory measured by macOS `ps`, including Python, Torch and weights; it is not a GPU-memory measurement. CPU decode was roughly 0.52 ms per character after warmup. This is one run on one machine; latency and RSS will vary on reruns.

The learned absolute positions cover 256 characters. The driver wraps positions beyond that, as the public footprint benchmark does. The long-stream rows prove bounded, finite inference state, **not** long-distance recall, quality beyond the training length, or frontier-model parity. The public [generator](https://huggingface.co/staccs/lecore-hrr-gpt2/blob/b6d32598a859f14b023a39f18b60673fcb6ce737/generate.py#L51) itself recomputes a 256-character window; our driver carries state explicitly instead.

## Quality, checkpoint size and upstream location

- The uploaded [Qwen2.5-1.5B conversion receipt](https://huggingface.co/staccs/holo-llm-hrr-attention/blob/74f9e6d2ccc5d87a4208f50c87f15701ce161089/cloud/results_convert_Qwen2.5-1.5B.json) reports perplexity **4,477.45 versus 8.44** for the teacher. Its 308,671,290-byte checkpoint stores selected trainable parameters, not a complete 4B model. The [postmortem](https://huggingface.co/staccs/holo-llm-hrr-attention/blob/74f9e6d2ccc5d87a4208f50c87f15701ce161089/POSTMORTEM.md) documents unsuccessful pretrained conversions and chance-level planted recall at million-step scales despite finite constant state.
- The newer uploaded [matched 303M training experiment](https://huggingface.co/staccs/lecore-hrr-gpt2/blob/b6d32598a859f14b023a39f18b60673fcb6ce737/RESULTS_303M.md) reports validation loss **4.5138 HRR versus 3.1902 softmax**, a **41.5%** gap, with one run per arm. Both checkpoints exist. Its old 303M/709M TinyShakespeare figures were reported without recoverable checkpoints.
- The explicit **18 GiB → approximately 4 GiB** claim is on the [9B Qwen assimilation card](https://huggingface.co/staccs/lecore-qwen35-9b-assimilated/blob/cdab9aa29ae9942ac4bf19af3da5878c032bac94/README.md). It concerns weight requantization, a separate operation from KV removal. No 4B converted checkpoint appeared among the six audited public model trees. Their exact card revisions are in `sources.json`.
- Assimilated Qwen3.5 configurations retain full-attention layers; the [Flash card](https://huggingface.co/staccs/lecore-deepseek-v4-flash-hrr/blob/c78c0787d246bb7b509b9918627e0f1264bc13fc/README.md) explicitly describes unmodified attention with spill/rank/inject. The BGE card concerns encoder weight quantization.
- At the audit snapshot, leCore `main` was [`5cef1ae`](https://github.com/AnOversizedMooseWithSocks/leCore/tree/5cef1aecedde57cf2bc5213d7beb5c669327e925) (0.2.29) and `silly` was [`c5ba444`](https://github.com/AnOversizedMooseWithSocks/leCore/tree/c5ba4442011cdcbed35d5edd0a087db1c460a7d5). Their inference code was identical; only VERSION, release tooling/tests and test-duration records differed. No `better` branch was advertised. All 487 locally reachable commits were searched for the HF surgery paths and replacement identifiers, without a match. Its own [notes](https://github.com/AnOversizedMooseWithSocks/leCore/blob/5cef1aecedde57cf2bc5213d7beb5c669327e925/docs/NOTES_concepts.md#L65044) identify the GPT2 HRR work as downstream.
- leCore's [gather attention](https://github.com/AnOversizedMooseWithSocks/leCore/blob/5cef1aecedde57cf2bc5213d7beb5c669327e925/holographic/io_and_interop/holographic_gatherattn.py#L32) reduces scoring work over existing K/V. Its [low-rank cache](https://github.com/AnOversizedMooseWithSocks/leCore/blob/5cef1aecedde57cf2bc5213d7beb5c669327e925/holographic/caching_and_storage/holographic_kvcompress.py#L115) and [GDN runtime's full-attention cache](https://github.com/AnOversizedMooseWithSocks/leCore/blob/5cef1aecedde57cf2bc5213d7beb5c669327e925/holographic/io_and_interop/holographic_gdnruntime.py#L990) still grow per token. Switching to `silly` offers no nil-KV upgrade.

## Reproduce without storing weights in this repository

Run from this directory. `prepare.py` fetches only eight pinned inputs, verifies byte lengths/SHA256 values from `sources.json`, and caches them under the OS temporary directory. The only weight download is the 3.4 MB tiny checkpoint; no pretrained Qwen weights are needed. Set `LECORE_KV_AUDIT_CACHE` or pass the same `--cache-dir` to preparation and verification to choose another cache.

```sh
python3 prepare.py
uv run --python 3.12 --with torch==2.14.1 --with transformers==5.18.0 --with numpy==2.5.3 python verify_swap_cache.py
uv run --python 3.12 --with torch==2.14.1 --with transformers==4.44.2 --with numpy==2.5.3 python verify_streaming.py
```

For the swap test alone, use `python3 prepare.py --kind swap`. Python 3.12.14 was used for the recorded runs. Torch/Transformers live in uv's dependency cache; `prepare.py` needs only the standard library. The streaming RSS sampler requires POSIX `ps` (tested on macOS). Reruns write ignored `rerun_swap_results.json` and `rerun_streaming_results.json`, preserving the recorded observations. Use `--output` to choose another result path.

The fetched HRR sources/checkpoint are third-party MIT artifacts, retained in the temporary cache rather than copied into this repository. This directory stores our verification scripts, source manifest and recorded results only.

