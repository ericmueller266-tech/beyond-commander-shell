        // —— 时区 / 当地时间 / 天气（点击才查询）——
        const tzLabel = make('label', '联系人时区', secClock), tz = make('select', null, tzLabel);
        const tzList = TIMEZONES.slice();
        if (s.contact.timezone && !tzList.some(([v]) => v === s.contact.timezone)) tzList.push([s.contact.timezone, s.contact.timezone]);
        for (const [v, tx] of tzList) make('option', tx, tz).value = v;
        tz.value = s.contact.timezone || '';
        tz.addEventListener('change', () => { s.contact.timezone = tz.value; touchField(s, 'timezone'); clock(); });
        const localTime = make('div', null, secClock);
        localTime.className = 'crm-localtime';
        localTime.setAttribute('data-local-time', '1');
        const weatherRow = make('div', null, secClock); weatherRow.className = 'crm-weather-row';
        const weatherText = make('div', null, weatherRow);
        weatherText.className = 'crm-weather';
        const cameraBox=make('div',null,secClock);let weatherQuery=0;
        const weatherBtn = make('button', '查询当地天气', weatherRow);
        weatherBtn.type = 'button'; weatherBtn.className = 'crm-btn small secondary';
        weatherBtn.addEventListener('click', () => {
            const city = str(s.contact.city).trim();
            if (!city) { weatherText.textContent = '请先填写城市'; return; }
            weatherText.textContent = '查询中…';
            const ticket=++weatherQuery;cameraBox.replaceChildren();
            fetchWeather(city, w => {
                if(ticket!==weatherQuery||session!==s||!weatherText.isConnected||str(s.contact.city).trim()!==city)return;
                if(w)cityViews(cameraBox,w.lat,w.lon);
                if (session !== s || !weatherText.isConnected) return;
                weatherText.textContent = w ? '😇 '+w.city+' · '+cityCondition(w.code)+' · '+w.temp+' °C' : '天气获取失败，请核对城市名称';
            });
        });
        make('small', '点击才查询，将城市名称发送给天气服务。请核对返回的地区。', secClock).className = 'crm-small';
        {
            const cityBox = make('div', null, secClock); cityBox.className = 'crm-city';
            const cityBtn = make('button', '当地动态：时间、预警、地震、新闻', secClock); cityBtn.type = 'button'; cityBtn.className = 'crm-btn small secondary crm-block';
            cityBtn.addEventListener('click', async () => {
                const city = str(s.contact.city).trim();
                if (!city) { cityBox.textContent = '请先在“城市”里填客户告诉你的城市'; return; }
                cityBtn.disabled = true; cityBox.textContent = '查询中…';
                let v = null;
                try { v = await crmCityInfo(city); } catch { }
                cityBtn.disabled = false;
                if (session !== s || !cityBox.isConnected) return;
                // The profile remains mounted when its city is edited during a lookup.
                if (str(s.contact.city).trim() !== city) {
                    cityBox.textContent = '城市已更改，请重新查询当地动态。';
                    return;
                }
                // 没选时区：按城市自动填上，当地时间马上显示
                if (v?.tz && !s.contact.timezone && validTz(v.tz)) {
                    s.contact.timezone = v.tz; touchField(s, 'timezone');
                    if (![...tz.options].some(o => o.value === v.tz)) make('option', v.tz, tz).value = v.tz;
                    tz.value = v.tz; clock();
                }
                crmRenderCity(cityBox, v, s.contact.timezone);
            });
        }
