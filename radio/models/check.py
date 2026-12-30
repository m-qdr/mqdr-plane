from pathlib import Path
import yaml, subprocess, re

def tokens(node):
    if isinstance(node,dict):
        for k,v in node.items():
            yield 'K '+str(k)
            yield from tokens(v)
    elif isinstance(node,list):
        for v in node:
            yield from tokens(v)
    else:
        yield 'V '+str(node)

for board,folder,positions in [('gx12','GX12',(0,2)),('tx15','TX15-MAX',(0,1,2))]:
    raw=(Path('radio/models')/folder/'MQDR.yml').read_bytes()
    data=yaml.safe_load(raw)
    official=subprocess.check_output(['build-host/etx/parser'],input=raw).decode().splitlines()
    assert official==list(tokens(data))
    schema=Path(f'.cache/etx/edgetx-2.12.6/radio/src/storage/yaml/yaml_datastructs_{board}.cpp').read_text()
    def fields(struct,obj):
        section=schema.split('struct_'+struct+'[] = {',1)[1].split('};',1)[0]
        assert set(obj)<=set(re.findall('"([A-Za-z0-9_]+)"',section)), (struct,obj)
    fields('ModelData',data)
    fields('ModelHeader',data['header'])
    assert data['semver']=='2.12.6' and data['disableThrottleWarning']==0
    assert data['header']=={'name':'MQDR_Plane'}
    assert data['moduleData']=={0:{'type':'TYPE_NONE'},1:{'type':'TYPE_NONE'}}
    fields('ModuleData',data['moduleData'][0])
    assert data['switchWarning']=={'SA':{'pos':'up'}}
    mixes=data['mixData']
    assert len(mixes)==6
    for i,m in enumerate(mixes):
        fields('MixData',m)
        assert m['destCh']==min(i,4)
        assert m['srcRaw']==['Ail','Ele','Thr','Rud','MAX','MAX'][i]
        assert m['carryTrim']==int(i in (2,4,5))
        assert m['weight']==(-100 if i==4 else 100)
        assert m['mltpx']==('REPL' if i==5 else 'ADD')
        assert m.get('swtch')==('SA2' if i==5 else None)
    for pos in positions:
        ch=0
        for m in mixes[4:]:
            if m.get('swtch','SA'+str(pos))=='SA'+str(pos):
                ch=(0 if m['mltpx']=='REPL' else ch)+m['weight']
        assert ch==(100 if pos==2 else -100)
    print(folder,'PASS EdgeTX 2.12.6 tokens, schema fields, AETR, ARM, RF off')
