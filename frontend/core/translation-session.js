// #target web desktop
    function refreshWebSessionControls(){btDesign.apply();refreshCustomLanes();syncBar();if(barTone)barTone.value=cfg.tone;paintWebEnvironment();}
// #endtarget
// #target compat
    function refreshWebSessionControls(){refreshCustomLanes();syncBar();if(barTone)barTone.value=cfg.tone;paintWebEnvironment();}
// #endtarget
    function applyWebSessionPreferences(){if(!webChatKey()||context==='wa:pending')return;if(addressField)addressField.value=chatAddress();msgListCache=null;msgListTime=0;Object.assign(cfg,savedChatPreferences());lastWebPreference=JSON.stringify(normalizeChatPreferences(cfg));configRev++;review=null;productivity?.invalidate();cancelConfirm();refreshWebSessionControls();}
