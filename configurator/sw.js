const prefix = 'mqdr-plane:' + self.registration.scope + ':'
const name = prefix + 'v58'
const files = ['./','index.html','style.css','bench.js','calibration.js','limits.js','protocol.js','device_state.js','diagnostics_report.js','app.js','update.js','firmware_catalog.js','vendor/esptool-0.8.0.js','app.webmanifest','192.png','512.png']
self.addEventListener('install', event => {
  event.waitUntil(caches.open(name).then(async cache => {
    await cache.addAll(files)
    if (['localhost','127.0.0.1','[::1]'].includes(self.location.hostname)) {
      try {
        const response=await fetch('firmware/local-catalog.json',{cache:'no-store'})
        if(response.ok){
          const manifest=await response.clone().json()
          await cache.put('firmware/local-catalog.json',response)
          const paths=(manifest.images||[]).filter(x=>/^\d+\.\d+\.\d+$/.test(x.version)&&['main','service'].includes(x.kind)).map(x=>'firmware/'+x.version+'/'+x.kind+'.bin')
          await Promise.allSettled(paths.map(path=>cache.add(path)))
        }
      } catch {}
      try {
        const response=await fetch('local-firmware/catalog.json',{cache:'no-store'})
        if(response.ok){
          const manifest=await response.clone().json()
          await cache.put('local-firmware/catalog.json',response)
          const paths=(manifest.images||[]).filter(x=>/^[a-f0-9]{64}$/.test(x.build)&&x.build===x.sha256).map(x=>'local-firmware/'+x.build+'.bin')
          await Promise.allSettled(paths.map(path=>cache.add(path)))
        }
      } catch {}
    }
  }).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(prefix) && key !== name)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin!==self.location.origin) return
  event.respondWith(caches.open(name).then(cache =>
    event.request.cache==='no-store' ? fetch(event.request).catch(()=>cache.match(event.request).then(hit=>hit || Response.error())) :
    cache.match(event.request).then(hit => hit || fetch(event.request))))
})
