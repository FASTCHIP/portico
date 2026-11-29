"""Independent MCP client. Receives paths/aliases only; deliberately has no access to the test fixture or vault APIs."""
import asyncio,json,sys
from mcp import ClientSession,StdioServerParameters
from mcp.client.stdio import stdio_client
async def main():
 bridge,inv=sys.argv[1:];params=StdioServerParameters(command='node',args=[bridge,inv]);
 async with stdio_client(params) as (r,w),ClientSession(r,w) as sess:
  await sess.initialize(); tools=await sess.list_tools();print(json.dumps({'tools':[x.name for x in tools.tools]}),flush=True)
  while line:=await asyncio.to_thread(sys.stdin.readline):
   try:
    obj=json.loads(line);v=await sess.call_tool(obj['name'],obj.get('args',{}));resp={'error':getattr(v,'is_error',getattr(v,'isError',False)),'value':json.loads(v.content[0].text)}
   except Exception:resp={'failed':True}
   print(json.dumps(resp),flush=True)
if __name__=='__main__':asyncio.run(main())
