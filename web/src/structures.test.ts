import { afterEach, describe, expect, it, vi } from "vitest";
import { provenanceUrl, structureUrl } from "./structures.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Import the module with a structure service configured, as a deployed build has. */
async function withService(): Promise<typeof import("./structures.js")> {
  vi.stubEnv("VITE_STRUCTURE_API", "https://service.test/api/");
  vi.resetModules();
  return import("./structures.js");
}

function pdbResponse(body = "ATOM      1  N   TYR A   1      0.000   0.000   0.000\n"): Response {
  return new Response(body, { status: 200 });
}

describe("structureUrl", () => {
  it("resolves beside the app, so a Pages subpath works", () => {
    expect(structureUrl("AAAA-BBBB", "https://example.test/WikiMolGen2/")).toBe(
      "https://example.test/WikiMolGen2/structures/AAAA-BBBB.sdf",
    );
  });
});

describe("fetchCachedStructure", () => {
  it("returns the cached bytes and null for a miss", async () => {
    const { fetchCachedStructure } = await import("./structures.js");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(pdbResponse()));
    const hit = await fetchCachedStructure("AAAA-BBBB");
    expect(hit).not.toBeNull();
    expect(new TextDecoder().decode(hit ?? new Uint8Array())).toContain("ATOM");

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 404 })));
    expect(await fetchCachedStructure("CCCC-DDDD")).toBeNull();
  });

  it("treats a network error as a miss", async () => {
    const { fetchCachedStructure } = await import("./structures.js");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect(await fetchCachedStructure("EEEE-FFFF")).toBeNull();
  });
});

describe("requestGeneration", () => {
  it("trims the trailing slash and posts the request", async () => {
    const module = await withService();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ status: "started" }), { status: 202 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(module.STRUCTURE_API).toBe("https://service.test/api");
    expect(await module.requestGeneration({ key: "AAAA-BBBB", smiles: "CCO" })).toBe("started");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://service.test/api/api/generate");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ key: "AAAA-BBBB", smiles: "CCO" });
  });

  it("reports a busy service instead of queueing", async () => {
    const module = await withService();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 409 })));
    expect(await module.requestGeneration({ key: "AAAA-BBBB" })).toBe("busy");
  });

  it("reports a cached structure", async () => {
    const module = await withService();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: "cached" }), { status: 200 })),
    );
    expect(await module.requestGeneration({ key: "AAAA-BBBB" })).toBe("cached");
  });

  it("refuses to call anything when no service is configured", async () => {
    vi.resetModules();
    const module = await import("./structures.js");
    expect(module.generationAvailable()).toBe(false);
    await expect(module.requestGeneration({ key: "AAAA-BBBB" })).rejects.toBeInstanceOf(
      module.StructureServiceError,
    );
  });

  it("wraps a failed request in the service error", async () => {
    const module = await withService();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 500 })));
    await expect(module.requestGeneration({ key: "AAAA-BBBB" })).rejects.toThrow("500");
  });
});

describe("waitForStructure", () => {
  it("returns the file once the service has written it", async () => {
    const module = await withService();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(pdbResponse());
    vi.stubGlobal("fetch", fetchMock);
    const ticks: number[] = [];
    const bytes = await module.waitForStructure("AAAA-BBBB", {
      intervalMs: 1,
      timeoutMs: 5_000,
      onTick: (elapsed) => ticks.push(elapsed),
    });
    expect(bytes).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(ticks.length).toBe(1);
  });

  it("gives up at the timeout", async () => {
    const module = await withService();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 404 })));
    expect(await module.waitForStructure("AAAA-BBBB", { intervalMs: 1, timeoutMs: 0 })).toBeNull();
  });
});


describe("provenanceUrl", () => {
  it("sits beside the structure with a json name", () => {
    expect(provenanceUrl("AAAA-BBBB", "https://example.test/WikiMolGen2/")).toBe(
      "https://example.test/WikiMolGen2/structures/AAAA-BBBB.json",
    );
  });
});

describe("fetchProvenance", () => {
  it("reads the record and misses quietly", async () => {
    const { fetchProvenance } = await import("./structures.js");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ predictor: { method: "colabfold" } }), { status: 200 }),
      ),
    );
    expect((await fetchProvenance("AAAA-BBBB"))?.predictor?.method).toBe("colabfold");

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 404 })));
    expect(await fetchProvenance("CCCC-DDDD")).toBeNull();
  });
});

describe("describeProvenance", () => {
  it("names the method, the length and the confidence", async () => {
    const { describeProvenance } = await import("./structures.js");
    expect(
      describeProvenance({
        predictor: { method: "colabfold", sequence: "YGGFL", mean_plddt: "63.5" },
      }),
    ).toBe("colabfold, 5 residues, mean pLDDT 63.5");
    expect(describeProvenance(null)).toBe("");
  });
});
