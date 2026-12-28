// Ported verbatim from tanweai/pua hooks/frustration-trigger.sh (POSIX character
// classes translated: [[:alnum:]_] -> [A-Za-z0-9_]).
const TRIGGER_SOURCE =
  "try harder|stop giving|figure it out|you keep failing|keep failing|still failing|why.*fail|stop spinning|you broke|again\\?\\?\\?|third time|change approach|different approach|retry this|try again|not good enough|quality.*bad|terrible|sloppy|didn.?t (run|test|verify)|didn.?t even run|run the tests|verify your changes|before saying they work|no evidence|where.*evidence|show.*evidence|done without proof|not done|said.*fixed|PUA模式|/pua|(^|[^A-Za-z0-9_])pua([^A-Za-z0-9_]|$)|别偷懒|别摆烂|摆烂|又错了|还不行|怎么搞|降智|原地打转|能不能靠谱|认真点|不行啊|为什么还不行|你怎么又|换个方法|加油|再试试|再来一遍|别放弃|质量太差|不靠谱|重新做|怎么又失败|差不多就行|没做到位|没跑测试|没有测试|没验证|没有验证|证据呢|证据在哪|数据在哪|验收|闭环|自嗨|空口完成|别说完成|打工人提醒|置身钉内|置身钉外|无招|(^|[^A-Za-z])ONE([^A-Za-z]|$)|老板体感|周报|改口径|口径|每日一包|薛定谔的用户|病态敏捷|已读恐怖主义|望舒行动|全景监狱|透明鸟笼|人工个性化|温室数据|做错事|发心|捆柴|手感|油尽灯枯|查岗|泰坦尼克";

const TRIGGER = new RegExp(TRIGGER_SOURCE, "i");

// Traditional Chinese prompts are normalized to the Simplified forms that
// already exist in TRIGGER, so the trigger table stays a single source of truth
// shared with upstream. Only characters that occur in TRIGGER's Chinese phrases
// are mapped, plus a few Taiwan-specific same-concept term substitutions.
const TRAD_TO_SIMP: Record<string, string> = {
  別: "别", 懶: "懒", 擺: "摆", 爛: "烂", 錯: "错", 還: "还", 麼: "么",
  轉: "转", 換: "换", 譜: "谱", 認: "认", 點: "点", 為: "为", 個: "个",
  試: "试", 來: "来",
  棄: "弃", 質: "质", 沒: "没", 測: "测", 驗: "验", 證: "证", 據: "据",
  數: "数", 閉: "闭", 環: "环", 說: "说", 釘: "钉", 內: "内", 無: "无",
  闆: "板", 體: "体", 週: "周", 報: "报", 徑: "径", 敗: "败", 態: "态",
  讀: "读", 義: "义", 動: "动", 監: "监", 獄: "狱", 鳥: "鸟", 籠: "笼",
  溫: "温", 盡: "尽", 燈: "灯", 崗: "岗", 諤: "谔", 戶: "户", 發: "发",
};
const TRAD_CHARS = new RegExp(`[${Object.keys(TRAD_TO_SIMP).join("")}]`, "g");

export function normalizePromptForMatch(prompt: string): string {
  const terms = prompt
    // Taiwan-specific equivalents of the same trigger concepts.
    .replaceAll("品質", "質量")
    .replaceAll("資料", "數據")
    .replaceAll("薛丁格的使用者", "薛定谔的用户")
    .replaceAll("薛丁格的用戶", "薛定谔的用户")
    .replaceAll("薛定諤", "薛定谔")
    .replaceAll("鐵達尼號", "泰坦尼克");
  return terms.replace(TRAD_CHARS, (ch) => TRAD_TO_SIMP[ch] ?? ch);
}

export function matchesTrigger(prompt: string): boolean {
  return TRIGGER.test(normalizePromptForMatch(prompt));
}
