#!/usr/bin/python3 -I
"""This stdout is sudo's private askpass pipe; never the SSH or job stdout."""
import ctypes, os, pwd, re, resource, socket, sys, time

def main():
 resource.setrlimit(resource.RLIMIT_CORE,(0,0))
 if ctypes.CDLL(None).prctl(4,0,0,0,0)!=0:raise ValueError() # PR_SET_DUMPABLE=0
 user=pwd.getpwuid(os.getuid()).pw_name
 if len(sys.argv)!=2 or sys.argv[1] != '[sudo] password for '+user+': ':raise ValueError()
 parent=os.getppid();addr='/run/portico-asks/'+str(parent)
 with socket.socket(socket.AF_UNIX) as c:
  c.settimeout(8)
  for _ in range(80):
   try:c.connect(addr);break
   except (FileNotFoundError,ConnectionRefusedError):time.sleep(.01)
  else:raise ValueError()
  b=bytearray()
  while len(b)<=480:
   x=c.recv(481-len(b));
   if not x:break
   b.extend(x)
  if not 0<len(b)<=480 or any(x in b for x in (0,10,13)):raise ValueError()
  try:os.write(1,b);os.write(1,b'\n')
  finally:b[:]=b'\0'*len(b)
if __name__=='__main__':
 try:main()
 except Exception:sys.exit(1)
