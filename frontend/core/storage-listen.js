// Real extension events only support addListener. Receivers still validate
// the area and keys on that path. The injected runtime filters before cloning.
function listenStorage(event, keys, listener) {
    if (event.addKeyListener) event.addKeyListener(keys, listener);
    else event.addListener(listener);
}
