  function modelFamily(provider, model = "", apiFormat = "chat") {
    const m = String(model || "").toLowerCase();
    if (/(^|\/)gpt-oss/.test(m)) return "gpt-oss";
    if (provider === "openai") return /^(gpt-5|o\d)/.test(m) && !/chat/.test(m) ? "openai-reasoning" : "openai";
    if (provider === "anthropic") return "claude";
    if (provider === "gemini") return "gemini";
    if (provider === "cohere") return "cohere";
    if (provider === "deepseek") return "deepseek";
    if (/^custom:/i.test(String(provider))) {
      if (apiFormat === "anthropic") return "claude";
      if (apiFormat === "gemini") return "gemini";
      if (apiFormat === "responses") return "openai";
      return "generic";
    }
    if (provider === "openrouter") {
      if (/^openai\/(gpt-5|o\d)/.test(m)) return "openai-reasoning";
      if (/^openai\//.test(m)) return "openai";
      if (/^anthropic\//.test(m)) return "claude";
      if (/^google\//.test(m)) return "gemini";
    }
    return "generic";
  }
  const TEMPLATE_OF = {
    openai: "openai", "openai-reasoning": "openai", "gpt-oss": "openai", claude: "claude", gemini: "gemini",
    cohere: "cohere", deepseek: "generic", generic: "generic",
  };
  const strictNote = (target) =>
    "IMPORTANT: a previous attempt answered or commented on the message instead of translating it. Translate the text in <source> faithfully into " +
    target + ". Output the translation only.";
  const AUTHOR = { me: "Me", them: "Them" };
  function aiPrompt({ provider, model = "", apiFormat = "chat", to, text, context = [], author = "", strict = false } = {}) {
    const target = aiTarget(to);
    const family = modelFamily(provider, model, apiFormat);
    const template = TEMPLATE_OF[family] || "generic";
    const list = rules(target);
    const ex = examplesFor(text, to);
    const ctx = (Array.isArray(context) ? context : []).filter((x) => typeof x === "string" && x.trim());
    const who = AUTHOR[author] || "";
    let system, user;
    if (template === "openai") {
      system =
        (family === "gpt-oss" ? "Reasoning: low\n\n" : "") +
        "# Role\nYou translate chat messages into " + target + ".\n\n# Instructions\n" + list.map((r) => "- " + r).join("\n") +
        (ex.length ? "\n\n# Examples\n" + ex.map(([s, t]) => "<source>" + s + "</source>\n" + t).join("\n\n") : "") +
        "\n\n# Output\nOnly the " + target + " translation of the text inside <source>. No quotes, labels or tags.";
      user =
        (ctx.length ? "# Earlier messages (for understanding only; do not translate or output them)\n" + ctx.join("\n") + "\n\n" : "") +
        "# Message to translate" + (who ? " (written by " + who + ")" : "") + "\n<source>\n" + text + "\n</source>";
    } else if (template === "claude") {
      system =
        "You translate chat messages into " + target + ".\n\n<rules>\n" + list.map((r, i) => i + 1 + ". " + r).join("\n") + "\n</rules>" +
        (ex.length
          ? "\n\n<examples>\n" + ex.map(([s, t]) => "<example>\n<source>" + s + "</source>\n<translation>" + t + "</translation>\n</example>").join("\n") + "\n</examples>"
          : "") +
        "\n\nReply with only the " + target + " translation of the text in <source>, without tags, quotes or comments.";
      user =
        (ctx.length ? "<context>\n" + ctx.join("\n") + "\n</context>\n\n" : "") +
        (who ? "This message was written by " + who + ". " : "") + "Translate it into " + target + ".\n<source>\n" + text + "\n</source>";
    } else if (template === "gemini") {
      // Gemini 官方建议：简短直接；数据在前，具体指令放在最后
      system = "Translate chat messages into " + target + ". Output only the translation.\n" + list.map((r) => "- " + r).join("\n");
      user =
        (ctx.length ? "Earlier messages (for understanding only; do not translate them):\n" + ctx.join("\n") + "\n\n" : "") +
        "Message" + (who ? " written by " + who : "") + ":\n<source>\n" + text + "\n</source>\n\n" +
        "Translate the message in <source> into " + target + ". Output only the translation.";
    } else if (template === "cohere") {
      system =
        "## Task and context\nYou translate chat messages into " + target + ".\n\n## Style guide\n" + list.map((r) => "- " + r).join("\n") +
        (ex.length ? "\n\n## Examples\n" + ex.map(([s, t]) => "<source>" + s + "</source> → " + t).join("\n") : "") +
        "\n\nAnswer with the translation only.";
      user =
        (ctx.length ? "Earlier messages (context only, do not translate or output them):\n" + ctx.join("\n") + "\n\n" : "") +
        "Message" + (who ? " written by " + who : "") + ":\n<source>\n" + text + "\n</source>";
    } else {
      system =
        "You are a translation engine. Translate the text inside <source> into " + target + ".\nRules:\n" + list.map((r) => "- " + r).join("\n") +
        (ex.length ? "\nExamples:\n" + ex.map(([s, t]) => "<source>" + s + "</source> → " + t).join("\n") : "") +
        "\nOutput only the translation.";
      user =
        (ctx.length ? "Earlier messages (context only, do not translate or output them):\n" + ctx.join("\n") + "\n\n" : "") +
        "Message" + (who ? " written by " + who : "") + ":\n<source>\n" + text + "\n</source>";
    }
    if (strict) system += "\n\n" + strictNote(target);
    return { system, user, family, template };
  }
