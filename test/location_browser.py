"""Exercise both WebOS weather packages via one simulated high-accuracy watch. All network intercepted."""
import argparse
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
SHELL = """<style>html,body{margin:0;height:100%}.window-content{height:100%}</style>
<body><script type="module">
import {createLocationService} from './location.mjs';
import {mount as mountMap} from './app.mjs';
import {mount as mountWeather} from './weather.mjs';
import {L,loadLibraries} from './js/libraries.js';
const permission=Object.assign(new EventTarget(),{state:'prompt'});
navigator.permissions.query=async()=>permission;
window.watches=0;window.clears=0;
navigator.geolocation.getCurrentPosition=()=>{throw Error('Independent geolocation')};
navigator.geolocation.watchPosition=(success,error,options)=>{
 if(!options.enableHighAccuracy||options.maximumAge!==0)throw Error('Imprecise request');
 window.fix=(latitude,accuracy)=>success({coords:{latitude,longitude:-80.1234567,accuracy},timestamp:Date.now()});
 return ++window.watches;
};
navigator.geolocation.clearWatch=()=>window.clears++;
window.revoke=()=>{permission.state='denied';permission.dispatchEvent(new Event('change'))};
localStorage.setItem('isobar.view',JSON.stringify('flat'));
const service=createLocationService({valid:()=>true,confirm:async()=>true,changed:()=>{}});
const host=id=>{
 const signal=new AbortController().signal;
 return {signal,w:{},storage:{signedInSubject:()=>null},session:()=>({public:{kind:'registered'}}),
    location:service.consumer(id,signal),setTitle:s=>window[id+'Title']=s};
};
await loadLibraries();
const set=L.Marker.prototype.setLatLng;
L.Marker.prototype.setLatLng=function(point){ window.marker=point;return set.call(this,point); };
const map=mountMap(host('weather-maps'));
const weather=mountWeather(host('weather'));
document.body.append(map.element,weather.element);
</script>"""


def run(pw,service,weather):
    browser=pw.chromium.launch(args=['--disable-webgl'])
    page=browser.new_page(viewport={"width":1366,"height":800}, service_workers='block')
    page.set_default_timeout(6500)
    errors=[]
    visits=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    def serve(route):
        url=urlsplit(route.request.url)
        if url.hostname != "desktop.invalid":
            return route.abort()
        if url.path=='/':
            return route.fulfill(body=SHELL,content_type='text/html')
        if url.path=='/services/weather/weather':
            q=parse_qs(url.query)
            visits.append(q)
            stamp='2026-01-01T00:00:00Z'
            now=dict(time=stamp,temperature=12,kind='clear',isDay=True,humidity=50,windSpeed=5)
            day=dict(date=stamp[:10],kind='clear',min=8,max=13,source='forecast')
            place=dict(lat=float(q['lat'][0]),lon=float(q['lon'][0]),name=q.get('name',['Fixture'])[0],id='fixture')
            return route.fulfill(json=dict(provider='nws',timezone='UTC',current=now,hourly=[now],daily=[day],
                                          forecastDays=1,climateDays=0,place=place,fetchedAt=stamp,notes=[]))
        if url.path.startswith('/services/weather/'):
            errors.append(url.path)
            return route.abort()
        file={'/weather.mjs':weather,'/location.mjs':service}.get(url.path)
        if not file:
            file=(ROOT/url.path.lstrip('/')).resolve()
            assert file.is_relative_to(ROOT)
        if file.is_file():
            return route.fulfill(path=file)
        route.abort()
    page.route("**/*",serve)
    try:
        page.goto("https://desktop.invalid/")
        page.locator(".isobar-content[data-state=ready]").wait_for()
        page.locator(".hero").wait_for()
        assert page.evaluate("watches===0")
        page.locator("#locate").click()
        page.wait_for_function("watches===1")
        page.evaluate("fix(41.100001,500)")
        page.wait_for_function("window['weather-mapsTitle']==='My location'",timeout=400)
        page.get_by_role("button",name="Change place",exact=True).click()
        page.get_by_role("menuitem",name="Change place").click()
        page.locator(".locate-btn").click()
        page.evaluate("()=>{fix(41.231235,7);fix(41.345678,3)}")
        page.wait_for_function("marker[0]===41.345678&&weatherTitle==='My location'&&window['weather-mapsTitle']==='My location'")
        page.locator('#strip-now').get_by_text("Loading forecast").wait_for(state="hidden")
        assert page.evaluate("watches===1 && marker[1]===-80.1234567")
        assert page.locator('#strip-save').is_hidden()
        for _ in range(80):
            if len([q for q in visits if q["lat"]==["41.35"]])>=2: break
            page.wait_for_timeout(25)
        assert len([q for q in visits if q['lat']==['41.35'] and q['lon']==['-80.12']])>=2,visits
        assert '41.345678' not in str(visits) and '-80.1234567' not in str(visits)
        page.evaluate("window.noise=setInterval(()=>fix(41.459876,4),50)")
        page.wait_for_timeout(1800)
        page.evaluate("clearInterval(noise)")
        assert len([q for q in visits if q['lat']==['41.46'] and q['lon']==['-80.12']])==2,visits
        page.evaluate("fix(41.789,2);revoke()")
        page.wait_for_timeout(1300)
        assert not [q for q in visits if q["lat"]==["41.79"]], visits
        page.wait_for_function("clears===1&&weatherTitle.includes('Atlanta')")
        assert page.locator('#strip').is_hidden()
        assert page.evaluate("!JSON.stringify(localStorage).includes('41.34')")
        assert not errors,errors
        print("PASS one watch, precise marker refinements, two rounded forecasts, revocation and no saved fix")
    except Exception:
        print(errors[:4],visits[-3:])
        raise
    finally:
        browser.close()


if __name__=='__main__':
    args=argparse.ArgumentParser()
    args.add_argument('--service',type=Path,required=True)
    args.add_argument('--weather',type=Path,required=True)
    options=args.parse_args()
    with sync_playwright() as pw:
        run(pw,options.service.resolve(),options.weather.resolve())
