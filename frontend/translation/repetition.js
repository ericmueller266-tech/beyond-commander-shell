  // 模型在重复同一段话（截断时用来判断：重复就不再加长重试）
  function looksRepetitive(text) {
    const s = String(text || "");
    if (s.length < 120) return false;
    const tail = s.slice(-40);
    let count = 0,
      at = s.indexOf(tail);
    while (at >= 0 && count < 4) {
      count++;
      at = s.indexOf(tail, at + 1);
    }
    return count >= 3;
  }
