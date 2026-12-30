'use strict'
;(function (root) {
  const repository='m-qdr/mqdr-plane'
  const api='https://api.github.com/repos/'+repository+'/releases'
  const raw='https://raw.githubusercontent.com/'+repository+'/'
  const versionPattern=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
  const roles=['main','service']
  const valid=(size,hash)=>Number.isInteger(size)&&size>=80&&size<=0x100000&&/^[a-f0-9]{64}$/.test(hash)
  const localHost=hostname=>['localhost','127.0.0.1','[::1]'].includes(hostname)
  function publicEntries(rows) {
    const items=[]
    for(const release of Array.isArray(rows)?rows:[]) {
      const match=typeof release?.tag_name==='string'&&release.tag_name.match(/^firmware-v(.+)$/)
      if(!match||!versionPattern.test(match[1])||release.draft!==false||!Array.isArray(release.assets))continue
      const version=match[1]
      for(const kind of roles) {
        const name='MQDR_Plane-v'+version+'-esp32c6-'+kind+'.bin'
        const candidates=release.assets.filter(a=>a?.name===name&&a.state==='uploaded')
        if(candidates.length!==1)continue
        const a=candidates[0],hash=typeof a.digest==='string'&&a.digest.startsWith('sha256:')?a.digest.slice(7):''
        if(!valid(a.size,hash))continue
        items.push({id:'github:'+version,version,kind,size:a.size,hash,source:'github',prerelease:release.prerelease===true,
          url:raw+release.tag_name+'/configurator/firmware/'+version+'/'+kind+'.bin'})
      }
    }
    return items
  }
  function localEntries(manifest) {
    if(manifest?.schema!==1||!Array.isArray(manifest.images))return []
    const items=[]
    for(const a of manifest.images) {
      if(!a||typeof a.version!=='string'||!versionPattern.test(a.version)||!roles.includes(a.kind)||!valid(a.size,a.sha256))continue
      items.push({id:a.version,version:a.version,kind:a.kind,size:a.size,hash:a.sha256,source:'local',prerelease:true,
        url:'./firmware/'+a.version+'/'+a.kind+'.bin'})
    }
    return items
  }
  function devEntries(manifest) {
    if(manifest?.schema!==1||!Array.isArray(manifest.images))return []
    const items=[]
    for(const a of manifest.images) {
      if(!a||typeof a.version!=='string'||!versionPattern.test(a.version)||!roles.includes(a.kind)||!valid(a.size,a.sha256)||a.build!==a.sha256)continue
      items.push({id:'local:'+a.sha256,version:a.version,kind:a.kind,size:a.size,hash:a.sha256,source:'local',prerelease:true,
        build:a.sha256.slice(0,8),url:'./local-firmware/'+a.sha256+'.bin'})
    }
    return items
  }
  function merge(...sets) {
    const groups=new Map()
    for(const item of sets.flat()) {
      const key=item.id+':'+item.kind
      if(groups.has(key))groups.set(key,null)
      else groups.set(key,item)
    }
    return [...groups.values()].filter(Boolean).sort((a,b)=>b.version.localeCompare(a.version,undefined,{numeric:true})||
      a.source.localeCompare(b.source))
  }
  async function getJSON(fetcher,url) {
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000)
    try{
      const response=await fetcher(url,{signal:controller.signal,cache:'no-store',credentials:'omit',redirect:'error'})
      if(!response.ok)throw Error('catalog unavailable')
      return {data:await response.json(),link:response.headers?.get('link')||''}
    }finally{clearTimeout(timer)}
  }
  async function remote(fetcher) {
    const items=[]
    for(let page=1;page<=10;page++){
      try {
        const {data:rows,link}=await getJSON(fetcher,api+'?per_page=100&page='+page)
        if(!Array.isArray(rows))throw Error('unexpected catalog')
        items.push(...publicEntries(rows))
        if(rows.length<100 || (link&&!/rel="next"/.test(link)))return {items,complete:true}
      } catch {
        if(page===1)throw Error('github unavailable')
        return {items,complete:false}
      }
    }
    return {items,complete:false}
  }
  async function localCatalog(fetcher,url,parse) {
    const {data}=await getJSON(fetcher,url)
    if(data?.schema!==1||!Array.isArray(data.images))throw Error('invalid local catalog')
    return parse(data)
  }
  async function load(hostname,fetcher) {
    const local=localHost(hostname)
    const [github,bench,dev]=await Promise.allSettled([remote(fetcher),local?localCatalog(fetcher,'./firmware/local-catalog.json',localEntries):[],local?localCatalog(fetcher,'./local-firmware/catalog.json',devEntries):[]])
    return {images:merge(github.status==='fulfilled'?github.value.items:[],bench.status==='fulfilled'?bench.value:[],dev.status==='fulfilled'?dev.value:[]),
      githubOK:github.status==='fulfilled',githubComplete:github.status==='fulfilled'&&github.value.complete,local,localOK:bench.status==='fulfilled'||dev.status==='fulfilled'}
  }
  root.FirmwareCatalog={publicEntries,localEntries,devEntries,merge,load,localHost}
})(globalThis)
