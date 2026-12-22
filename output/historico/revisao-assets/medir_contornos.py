from pathlib import Path
import cv2
import numpy as np
P=Path(__file__).resolve().parents[1]
rgb=cv2.cvtColor(cv2.imread(str(P/'logos/kondify-b-paleta-01-petroleo-dourado-v1.png')),cv2.COLOR_BGR2RGB)[280:580,170:1400].astype(float)
base=(255-rgb).max(2)>100
for name, mask in [('petroleo',base&(rgb[:,:,0]<rgb[:,:,1]*.9)),('dourado',base&(rgb[:,:,0]>rgb[:,:,1]*1.1))]:
 n,labels,stats,_=cv2.connectedComponentsWithStats(mask.astype('uint8'))
 for i in range(1,n):
  if stats[i,4]<30:continue
  cs,_=cv2.findContours((labels==i).astype('uint8'),cv2.RETR_LIST,cv2.CHAIN_APPROX_SIMPLE)
  print(name,stats[i,:4].tolist(),[cv2.approxPolyDP(c,2.3,True).reshape(-1,2).tolist() for c in cs])
