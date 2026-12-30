import assert from 'node:assert/strict'

export async function checkFooter(send,run) {
  for (const width of [320,1280,375]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:812,mobile:width<761,deviceScaleFactor:1})
    const result = await run(`(() => {
      const footer=document.querySelector('.versionFooter')
      const rect=()=>footer.getBoundingClientRect()
      scrollTo(0,0)
      const top=rect().top
      scrollTo(0,document.documentElement.scrollHeight)
      const last=Math.max(...[...footer.parentElement.children]
        .filter(e=>e!==footer).map(e=>e.getBoundingClientRect().bottom))
      const ok=getComputedStyle(footer).position==='fixed' && top===rect().top &&
        rect().bottom===innerHeight && rect().height>0 && last<=top+1 &&
        footer.scrollWidth<=innerWidth && rect().left>=0 && rect().right<=innerWidth
      const info={top,last,bottom:rect().bottom,scrollY,width:footer.scrollWidth,innerWidth}
      scrollTo(0,0)
      return ok ? true : info
    })()`)
    assert.equal(result,true,'footer '+width+' '+JSON.stringify(result))
  }
}
