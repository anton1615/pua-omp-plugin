import { describe, expect, test } from "bun:test";
import { FLAVORS, getFlavor } from "../extensions/pua/flavors";

describe("getFlavor", () => {
  test("defaults to unlocked alibaba when flavor absent", () => {
    const state = getFlavor({});
    expect(state.flavor).toBe("alibaba");
    expect(state.locked).toBe(false);
    expect(state.icon).toBe(FLAVORS.alibaba.icon);
    expect(state.l1).toBe(FLAVORS.alibaba.l1);
    expect(state.language).toBe("");
  });

  test("auto and invalid flavors default to unlocked alibaba", () => {
    for (const flavor of [
      "auto",
      "Auto",
      "AUTO",
      "自动",
      "not-a-flavor",
      "ALIBABA",
      "constructor",
      "toString",
      "__proto__",
      "hasOwnProperty",
    ]) {
      const state = getFlavor({ flavor });
      expect(state.flavor).toBe("alibaba");
      expect(state.locked).toBe(false);
    }
  });

  test("explicit valid flavor locks, including Chinese aliases", () => {
    expect(getFlavor({ flavor: "huawei" })).toMatchObject({
      flavor: "huawei",
      locked: true,
      methodologyFile: "methodology-huawei.md",
    });
    expect(getFlavor({ flavor: "华为" })).toMatchObject({
      flavor: "huawei",
      locked: true,
    });
    expect(getFlavor({ flavor: "alibaba" })).toMatchObject({
      flavor: "alibaba",
      locked: true,
    });
    expect(getFlavor({ flavor: "Netflix" })).toMatchObject({
      flavor: "netflix",
      locked: true,
    });
    expect(getFlavor({ flavor: "微软" })).toMatchObject({
      flavor: "microsoft",
      locked: true,
    });
  });

  test("ding aliases all resolve to locked ding", () => {
    for (const alias of [
      "ding",
      "Ding",
      "钉",
      "钉钉",
      "钉味",
      "钉内",
      "钉外",
      "置身钉内",
      "置身钉外",
      "dinginside",
      "dingoutside",
    ]) {
      expect(getFlavor({ flavor: alias })).toMatchObject({
        flavor: "ding",
        locked: true,
        methodologyFile: "methodology-ding.md",
      });
    }
  });

  test("methodologyFile mappings", () => {
    expect(getFlavor({ flavor: "musk" }).methodologyFile).toBe("methodology-tesla.md");
    expect(getFlavor({ flavor: "jobs" }).methodologyFile).toBe("methodology-apple.md");
    expect(getFlavor({ flavor: "jd" }).methodologyFile).toBe("methodology-jd.md");
    expect(getFlavor({ flavor: "xiaomi" }).methodologyFile).toBe("methodology-xiaomi.md");
    expect(getFlavor({ flavor: "amazon" }).methodologyFile).toBe("methodology-amazon.md");
    expect(getFlavor({ flavor: "microsoft" }).methodologyFile).toBe("methodology-microsoft.md");
    expect(getFlavor({ flavor: "ding" }).methodologyFile).toBe("methodology-ding.md");
    expect(getFlavor({ flavor: "tencent" }).methodologyFile).toBe("methodology-tencent.md");
    expect(getFlavor({ flavor: "baidu" }).methodologyFile).toBe("methodology-baidu.md");
  });

  test("language zh overrides only netflix, musk, jobs, amazon", () => {
    const netflix = getFlavor({ flavor: "netflix", language: "zh" });
    expect(netflix.language).toBe("zh");
    expect(netflix.l1).toContain("职业球队");
    expect(netflix.methodology).toBe(FLAVORS.netflix.methodology);

    const musk = getFlavor({ flavor: "musk", language: "中文" });
    expect(musk.language).toBe("中文");
    expect(musk.l1).toContain("极度硬核");

    const jobs = getFlavor({ flavor: "jobs", language: "zh" });
    expect(jobs.l1).toContain("A player");

    const amazon = getFlavor({ flavor: "amazon", language: "zh" });
    expect(amazon.l1).toContain("Customer Obsession");
    expect(amazon.l1).not.toBe(FLAVORS.amazon.l1);

    const alibaba = getFlavor({ flavor: "alibaba", language: "zh" });
    expect(alibaba.l1).toBe(FLAVORS.alibaba.l1);
    expect(alibaba.keywords).toBe(FLAVORS.alibaba.keywords);
    expect(alibaba.instruction).toBe(FLAVORS.alibaba.instruction);

    const huawei = getFlavor({ flavor: "huawei", language: "zh" });
    expect(huawei.l1).toBe(FLAVORS.huawei.l1);
  });

  test("methodology translations remain untouched under zh", () => {
    expect(getFlavor({ flavor: "netflix", language: "zh" }).methodology).toBe(
      FLAVORS.netflix.methodology,
    );
    expect(getFlavor({ flavor: "musk", language: "zh" }).methodology).toBe(
      FLAVORS.musk.methodology,
    );
  });
});

describe("FLAVORS table", () => {
  test("contains all 15 flavors with expected icons", () => {
    expect(Object.keys(FLAVORS).sort()).toEqual(
      [
        "alibaba",
        "bytedance",
        "huawei",
        "tencent",
        "baidu",
        "pinduoduo",
        "meituan",
        "jd",
        "xiaomi",
        "netflix",
        "musk",
        "jobs",
        "amazon",
        "microsoft",
        "ding",
      ].sort(),
    );
    expect(FLAVORS.ding.icon).toBe("📌");
    expect(FLAVORS.microsoft.icon).toBe("🪟");
    expect(FLAVORS.amazon.icon).toBe("🔶");
  });
});
