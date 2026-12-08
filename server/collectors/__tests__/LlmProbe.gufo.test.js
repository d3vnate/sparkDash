/**
 * gufo is a llama.cpp-compatible engine: it answers /slots and /props like
 * llama-server and publishes llamacpp:* gauges on /metrics. The llama.cpp path
 * must read those gauges and gufo's default_generation_settings.n_ctx.
 */
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { LlmProbe } from "../LlmProbe.js";

const GUFO_SLOTS = [
  {
    id: 0,
    n_ctx: 32768,
    is_processing: true,
    state: 1,
    n_prompt_tokens: 794,
    n_prompt_tokens_cache: 0,
    n_prompt_tokens_processed: 0,
    next_token: [{ has_next_token: true, n_remain: 4096, n_decoded: 150 }],
    model: "show-scout-analyzer",
  },
  {
    id: 1,
    n_ctx: 32768,
    is_processing: false,
    state: 0,
    n_prompt_tokens: 0,
    n_prompt_tokens_cache: 0,
    n_prompt_tokens_processed: 0,
    next_token: [{ has_next_token: false, n_remain: -1, n_decoded: 0 }],
    model: "show-scout-analyzer",
  },
];

const GUFO_PROPS = {
  model: "show-scout-analyzer",
  model_alias: "show-scout-analyzer",
  model_path: "c:\\Models\\Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf",
  build_info: "0.40.0 (37f2000)",
  total_slots: 2,
  default_generation_settings: { n_ctx: 32768 },
};

const GUFO_METRICS = `gufo_device_lost_total 0
llamacpp:prompt_tokens_total 5730703
llamacpp:prompt_tokens_cached_total 0
llamacpp:tokens_predicted_total 732302
llamacpp:requests_processing 1
llamacpp:requests_deferred 2
llamacpp:kv_cache_usage_ratio 0.25
`;

function jsonRes(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

function textRes(txt, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => txt,
    json: async () => ({}),
  };
}

function gufoProbe(port, fetchImpl) {
  const probe = new LlmProbe({ lanIp: "10.0.0.1" }, port);
  probe.backendType = "llama.cpp";
  probe.serverIsOpenAI = false;
  probe.authOpen = true;
  probe._lastDetectAt = Date.now();
  probe.lastProbeTime = Date.now() - 2000;
  probe.slotState.set(0, { decoded: 100, prompted: 0 });
  probe._fetch = fetchImpl;
  return probe;
}

test("gufo: /slots + /props + llamacpp /metrics fill KV, slots and context", async (t) => {
  t.mock.method(Date, "now", () => 10_000);
  const probe = gufoProbe(11436, async (url) => {
    const u = String(url);
    if (u.endsWith("/slots")) return jsonRes(GUFO_SLOTS);
    if (u.endsWith("/props")) return jsonRes(GUFO_PROPS);
    if (u.endsWith("/metrics")) return textRes(GUFO_METRICS);
    return jsonRes({}, 404);
  });

  const snap = await probe.probe();
  assert.equal(snap.backend, "llama.cpp");
  assert.equal(snap.modelId, "show-scout-analyzer");
  assert.equal(snap.contextLength, 32768);
  assert.equal(snap.slotsTotal, 2);
  assert.equal(snap.slotsActive, 1);
  assert.equal(snap.slots.running, 1);
  assert.equal(snap.slots.waiting, 2);
  assert.equal(snap.kvCacheUsage, 0.25);
  assert.ok(Math.abs(snap.generationTps - 25) < 2, `generationTps ${snap.generationTps}`);
});

test("gufo: a llama.cpp build without /metrics is probed once, then skipped", async (t) => {
  t.mock.method(Date, "now", () => 10_000);
  let metricsHits = 0;
  const probe = gufoProbe(11436, async (url) => {
    const u = String(url);
    if (u.endsWith("/slots")) return jsonRes(GUFO_SLOTS);
    if (u.endsWith("/props")) return jsonRes(GUFO_PROPS);
    if (u.endsWith("/metrics")) {
      metricsHits += 1;
      return jsonRes({}, 404);
    }
    return jsonRes({}, 404);
  });

  await probe.probe();
  await probe.probe();
  assert.equal(metricsHits, 1, "the missing /metrics is probed once, then skipped");
  assert.equal(probe.kvCacheUsage, null);
  assert.equal(probe.requestsRunning, null);
});
