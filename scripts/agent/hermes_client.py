"""Actual Hermes registry/transport acceptance. No LLM/API, no other servers, no existing Hermes profile."""
import json,os,sys,pathlib,tempfile

def main():
    bridge,inv,root=sys.argv[1:]; home=pathlib.Path(tempfile.mkdtemp(prefix='portico-hermes-',dir=root));os.environ['HERMES_HOME']=str(home)
    from hermes_constants import get_hermes_home
    assert pathlib.Path(get_hermes_home()).resolve()==home.resolve()
    from tools.mcp_tool_discovery import register_mcp_servers
    from tools.mcp_tool_lifecycle import shutdown_mcp_servers
    from tools.registry import registry
    names=register_mcp_servers({'portico':{'command':'node','args':[bridge,inv],'timeout':40,'connect_timeout':10,'sampling':{'enabled':False}}})
    def run(name,args):
        data=registry.dispatch('mcp__portico__'+name,args)
        if isinstance(data,str):data=json.loads(data)
        if 'error' in data:raise ValueError('registry rejected '+name)
        content=data.get('result',data)
        return json.loads(content) if isinstance(content,str) else content
    try:
        assert set(names)=={'mcp__portico__'+s for s in ('sessions_list','connection_open','connection_close','action_run','task_run')}
        rows=run('sessions_list',{})['sessions'];assert len(rows)==1
        cid=run('connection_open',{'sessionId':rows[0]['id']})['connectionId']
        assert run('action_run',{'connectionId':cid,'action':'system.kernel'})['result']=={'kernel':'Linux'}
        assert run('action_run',{'connectionId':cid,'action':'sudo.uid'})['result']=={'elevated':True}
        assert run('connection_close',{'connectionId':cid})['closed']
        print('HERMES_NATIVE_PASS',flush=True)
    finally:shutdown_mcp_servers(names={'portico'},timeout=5)
if __name__=='__main__':main()
