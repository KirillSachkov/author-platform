import sys
src=open(sys.argv[1],encoding='utf-8').read()
def rep(s,a,b):
    assert s.count(a)==1,(a[:80],s.count(a)); return s.replace(a,b)
d=src
d=rep(d,"DEV: [['320', '320'], ['360', '360'], ['390', '390'], ['430', '430'], ['844', '844'], ['768', '768'], ['1024', '1024']],","DEV: [['1280', '1280'], ['1440', '1440'], ['1920', '1920']],")
d=rep(d,"device: p.device || '390'","device: p.device || '1440'")
d=rep(d,'<div style="width: 1620px; height: 1260px; box-sizing: border-box; padding: 32px;','<div style="width: 2440px; height: 1480px; box-sizing: border-box; padding: 32px;')
d=rep(d,'"$preview":{"width":1620,"height":1260}','"$preview":{"width":2440,"height":1480}')
d=rep(d,"BOARD: 'Телефон и планшет',","BOARD: 'Компьютер',")
d=rep(d,'<title>Платформа · актуальный прототип</title>','<title>Платформа · компьютер</title>')
open(sys.argv[2],'w',encoding='utf-8').write(d)
print('desktop generated')
