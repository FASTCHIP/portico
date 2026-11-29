import {randomUUID} from 'node:crypto';
import {requireHost,requirePort,requireUserName} from './security/validate';
// Read only bookmarks. Never process [Passwords], [Credentials], macros or executable settings.
export function mobaBookmarks(b:Buffer){let s:string;if(b[0]===255&&b[1]===254)s=b.toString('utf16le');else {try{s=new TextDecoder('utf-8',{fatal:true}).decode(b)}catch{s=new TextDecoder('windows-1251').decode(b)}}
 const rows:any[]=[],folders=new Set<string>();let current:string[]|undefined,sections=0,skipped=0;const groups:string[][]=[];
 for(const line of s.replace(/^\uFEFF/,'').split(/\r?\n/)){const h=/^\s*\[([^\]]+)\]\s*$/.exec(line);if(h){current=undefined;if(/^Bookmarks(?:_\d+)?$/i.test(h[1])){sections++;current=[];groups.push(current)}continue}if(current)current.push(line)}
 if(!sections)throw Error('Нет раздела [Bookmarks] / No MobaXterm bookmarks section');
 for(const g of groups){const folder=(g.find(l=>/^SubRep=/i.test(l))?.replace(/^SubRep=/i,'')||'').trim().split(/[\\/]+/).filter(Boolean).join('/');if(folder)folders.add(folder);
 for(const line of g){const m=/^([^=]+)=#\d+#([^#]*)/.exec(line);if(!m)continue;const [kind,host,port,user]=m[2].split('%');const proto=({'0':'ssh','7':'ssh','1':'telnet','4':'rdp'} as Record<string,string>)[kind];if(!proto){skipped++;continue}try {const name=m[1].trim();if(!name||name.length>1024)throw Error();rows.push({id:randomUUID(),name,protocol:proto,folder,cfg:{host:requireHost(host),port:requirePort(port||({ssh:22,rdp:3389,telnet:23} as Record<string,number>)[proto]),username:requireUserName(user||''),auth:'password'}})}catch{skipped++}}}
 return {rows,folders:[...folders],skipped};}
