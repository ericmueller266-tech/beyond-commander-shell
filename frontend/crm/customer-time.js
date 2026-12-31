function createCustomerTime(){
    function formatTime(ts) {
        const d = new Date(ts);
        const pad = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    // Only the opened customer's clocks need to stay live, regardless of history length.
    let clockZone, shortClock, fullClock;
    function customerClock(zone,full){
        if(zone!==clockZone){clockZone=zone;shortClock=fullClock=null;}
        const options={hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:zone||undefined};
        if(!full)return shortClock??=new Intl.DateTimeFormat('zh-CN',options);
        return fullClock??=new Intl.DateTimeFormat('zh-CN',{...options,year:'numeric',month:'2-digit',day:'2-digit',timeZoneName:'shortOffset'});
    }
    function validTz(tz) {
        try { customerClock(tz,false); return true; }
        catch { return false; }
    }
    return {formatTime,customerClock,validTz};
}
