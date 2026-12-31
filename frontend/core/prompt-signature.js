function createPromptSignature(validatePrompt){
    const signatureCache = new Map();
    function promptSignature(value) {
      const prompt = validatePrompt(value);
      if (!prompt) return '';
      if (signatureCache.has(prompt)) return signatureCache.get(prompt);
      let hash = 0xcbf29ce484222325n;
      for (let i = 0; i < prompt.length; i++) hash = BigInt.asUintN(64, (hash ^ BigInt(prompt.charCodeAt(i))) * 0x100000001b3n);
      const result = 'prompt:' + hash.toString(16).padStart(16, '0');
      if (signatureCache.size >= 32) signatureCache.delete(signatureCache.keys().next().value);
      signatureCache.set(prompt, result);
      return result;
    }
    function configSignatureParts(prompt, apiFormat = 'chat') {
      const parts = [], signature = promptSignature(prompt);
      if (signature) parts.push(signature);
      if (apiFormat === 'responses') parts.push('api:responses');
      return parts;
    }
    return {promptSignature,configSignatureParts};
}
