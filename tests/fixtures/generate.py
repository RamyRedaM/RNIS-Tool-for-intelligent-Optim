"""Realistic (synthetic) external files: openpyxl workbook, Nokia-style RAML, counter KPI export."""
import csv,gzip,zipfile,random,math,datetime as dt
from openpyxl import Workbook
random.seed(7)
F='fix/'
sites=[(f"AUH{i+1:03d}",500001+i,24.45+0.01*(i//4),54.37+0.011*(i%4)) for i in range(12)]
def rows4():
    out=[]
    for i,(s,m,la,lo) in enumerate(sites):
        for k in range(3):
            out.append(dict(site=s,mr=m,cell=f"{s}_L18_{k+1}",lcr=11+k,lat=la,lon=lo,az=[0,120,240][k],pci=(i*3+k)%504,e=1300,tac=1201,et=4,mt=2,h=30,bw=20,typ='Macro'))
    return out
R=rows4()
wb=Workbook();ws=wb.active;ws.title='LTE'
H=['Site ID','MRBTS ID','Cell Name','lcrId','Latitude','Longitude','Azimuth','E-Tilt','M-Tilt','Height','PCI','EARFCN DL','TAC','Bandwidth','Site Type']
ws.append(H)
for r in R: ws.append([r[k] for k in('site','mr','cell','lcr','lat','lon','az','et','mt','h','pci','e','tac','bw','typ')])
wb.save(F+'csdb_4g.xlsx')
with open(F+'csdb_4g.csv','w',newline='') as f:
    w=csv.writer(f);w.writerow(H)
    for r in R:w.writerow([r[k] for k in('site','mr','cell','lcr','lat','lon','az','et','mt','h','pci','e','tac','bw','typ')])
# wide layout
with open(F+'csdb_wide.csv','w',newline='') as f:
    w=csv.writer(f);w.writerow(['Site ID','MRBTS ID','Latitude','Longitude','AZ_1','AZ_2','AZ_3','PCI_1','PCI_2','PCI_3','EARFCN_1','EARFCN_2','EARFCN_3'])
    for i,(s,m,la,lo) in enumerate(sites): w.writerow([s,m,la,lo,0,120,240,i*3,i*3+1,i*3+2,1300,1300,1300])
# 5G csdb
with open(F+'csdb_5g.csv','w',newline='') as f:
    w=csv.writer(f);w.writerow(['Site ID','MRBTS ID','NR Cell Name','lcrId','Latitude','Longitude','Azimuth','NR PCI','NRARFCN','TAC','Technology'])
    for i,(s,m,la,lo) in enumerate(sites):
        for k in range(3): w.writerow([s,m,f"{s}_N78_{k+1}",101+k,la,lo,[0,120,240][k],(i*3+k)*2%1008,636666,5001,'5G'])
def mo(c,dn,p,extra=''):
    return f'<managedObject class="{c}" version="SBTS24R1" distName="{dn}">'+extra+''.join(f'<p name="{k}">{v}</p>' for k,v in p.items())+'</managedObject>\n'
def raml(body,d='2026-12-30T04:00:00'):
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE raml SYSTEM "raml20.dtd">\n<raml version="2.0" xmlns="raml20.xsd"><cmData type="actual" scope="all"><header><log dateTime="{d}" action="created"/></header>\n{body}</cmData></raml>'
b=''
for i,(s,m,la,lo) in enumerate(sites):
    P=f'PLMN-PLMN/MRBTS-{m}/LNBTS-{m}'
    b+=mo('NOKLTE:LNBTS',P,{'name':s})
    for k in range(3):
        inst=k+1; lcr=11+k   # LNCEL instance differs from lcrId
        pci=(i*3+k)%504
        if i==2 and k==0: pci=400           # discrepancy
        dn=f'{P}/LNCEL-{inst}'
        b+=mo('NOKLTE:LNCEL',dn,{'cellName':f"{s}_L18_{k+1}",'lcrId':lcr,'phyCellId':pci,'tac':1201,'pMax':430,'threshold1':90,'threshold2InterFreq':(34 if not(i==4 and k==0) else 40),'threshold2a':36,'a3Offset':6,'hysA3Offset':0,'administrativeState':'unlocked'},extra='<list name="emptyList"/>')
        b+=mo('NOKLTE:LNCEL_FDD',dn+'/LNCEL_FDD-0',{'earfcnDL':1300,'earfcnUL':19300,'dlChBw':200,'rootSeqIndex':(i*40+k*10)%838 if not(i==5 and k==1) else (5*40+0),'prachCS':12,'prachConfIndex':3,'prachFreqOff':4})
        # neighbour relations to every other sector of adjacent sites, both ways
        n=0
        for j,(s2,m2,*_ ) in enumerate(sites):
            if j!=i and abs(j//4-i//4)<=1 and abs(j%4-i%4)<=1:
                for q in range(3):
                    n+=1
                    if i==0 and j==1: continue   # one-way: site1->site2 missing
                    b+=mo('NOKLTE:LNREL',f'{dn}/LNREL-{n}',{'ecgiAdjEnbId':m2,'ecgiLcrId':11+q,'handoverAllowed':'forbidden' if (i==7 and j==6 and k==0 and q==0) else 'allowed'})
    # one live cell missing from the CSDB
b+=mo('NOKLTE:LNCEL',f'PLMN-PLMN/MRBTS-500001/LNBTS-500001/LNCEL-9',{'cellName':'AUH001_L18_4','lcrId':14,'phyCellId':450,'tac':1201,'administrativeState':'unlocked'})
x4=raml(b);open(F+'dump_4g.xml','w').write(x4);gzip.open(F+'dump_4g.xml.gz','wt').write(x4)
b=''
for i,(s,m,la,lo) in enumerate(sites):
    P=f'PLMN-PLMN/MRBTS-{m}/NRBTS-{m}'
    b+=mo('com.nokia.srbts.nrbts:NRBTS',P,{'gNbIdLength':24})+mo('com.nokia.srbts.nrbts:TRACKINGAREA',P+'/TRACKINGAREA-1',{'fiveGsTac':5001})
    for k in range(3): b+=mo('com.nokia.srbts.nrbts:NRCELL',f'{P}/NRCELL-{k+1}',{'cellName':f"{s}_N78_{k+1}",'lcrId':101+k,'physCellId':(i*3+k)*2%1008,'nrarfcn':636666,'gscn':7880 if i!=1 else 1,'chBw':100,'trackingAreaDN':P+'/TRACKINGAREA-1','administrativeState':1})
x5=raml(b);open(F+'dump_5g.xml','w').write(x5)
with zipfile.ZipFile(F+'dumps_all.zip','w',zipfile.ZIP_DEFLATED) as z: z.writestr('4g.xml',x4);z.writestr('5g.xml',x5)
# KPI counters, dd.mm.yyyy, 7 days hourly at 3 hours; cell AUH003_L18_2 bad RRC, sites 1-4 low HO from day 5
def kpi(path,xlsx=False):
    head=['PERIOD_START_TIME','LNCEL name','RRC.ConnEstabAtt','RRC.ConnEstabSucc','HO.IntraFreqOutAtt','HO.IntraFreqOutSucc','RRU.PrbTotDl']
    out=[]
    for d in range(7):
        for h in (9,14,20):
            t=dt.datetime(2026,12,24)+dt.timedelta(days=d,hours=h)
            for r in R:
                a=500+random.randint(0,200);ok=round(a*(0.90 if r['cell']=='AUH003_L18_2' else 0.998))
                ha=300;hs=round(ha*(0.85 if (int(r['site'][3:])<=4 and d>=4) else 0.99))
                out.append([t if xlsx else t.strftime('%d.%m.%Y %H:%M:%S'),r['cell'],a,ok,ha,hs,round(random.uniform(30,60),1)])
    out.append([out[0][0],'GHOST_CELL',100,99,100,99,10])
    if xlsx:
        wb=Workbook();ws=wb.active;ws.append(head)
        for o in out: ws.append(o)
        wb.save(path)
    else:
        w=csv.writer(open(path,'w',newline=''),delimiter=';');w.writerow(head);w.writerows(out)
kpi(F+'kpi_counters.csv');kpi(F+'kpi_counters.xlsx',True)
w=csv.writer(open(F+'kpi_long.csv','w',newline=''));w.writerow(['Date','Cell Name','KPI Name','Value'])
for d in range(3):
    for r in R[:6]: w.writerow([f'2026-12-{24+d}',r['cell'],'LTE RRC Setup SR',90 if r is R[0] else 99.8])
