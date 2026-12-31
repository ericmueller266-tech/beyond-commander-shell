  function incompleteOutput(data) {
    const limit = value => value === "length" || value === "max_tokens" || value === "MAX_TOKENS";
    return limit(data?.finish_reason) || limit(data?.stop_reason) || limit(data?.choices?.[0]?.finish_reason) ||
      limit(data?.candidates?.[0]?.finishReason) || data?.status === "incomplete";
  }
