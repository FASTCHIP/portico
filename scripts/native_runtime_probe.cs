// Windows release QA only. The Python entrypoint hashes the reviewed files before starting this fresh process.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;

public static class PorticoNativeProbe {
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetDefaultDllDirectories(uint flags);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr AddDllDirectory(string path);
    [DllImport("kernel32.dll")] static extern bool RemoveDllDirectory(IntPtr cookie);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr LoadLibraryExW(string path,IntPtr file,uint flags);
    [DllImport("kernel32.dll",CharSet=CharSet.Ansi,ExactSpelling=true)] static extern IntPtr GetProcAddress(IntPtr module,string name);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern uint GetModuleFileNameW(IntPtr module,StringBuilder buffer,int size);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate IntPtr StringResult();
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate IntPtr VersionResult(int index);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int SetProviderDir(IntPtr context,IntPtr path);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl,CharSet=CharSet.Ansi)] delegate IntPtr LoadProvider(IntPtr context,string name);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int UnloadProvider(IntPtr handle);
    static readonly string[] core={"libcrypto-3-x64.dll","libssl-3-x64.dll","libwinpr3.dll","libfreerdp3.dll","libfreerdp-client3.dll"};
    static readonly string[] flags={"WITH_OPENSSL","WITH_NATIVE_SSPI","WITH_SMARTCARD_PCSC","WITH_SMARTCARD_EMULATE","WITH_CLIENT_CHANNELS","WITH_FFMPEG","WITH_VIDEO_FFMPEG","WITH_DSP_FFMPEG","WITH_SWSCALE","WITH_GFX_H264","WITH_WINMM","WITH_AAD"};
    static T Function<T>(IntPtr m,string n) where T:class {
        IntPtr p=GetProcAddress(m,n);if(p==IntPtr.Zero) throw new InvalidOperationException("Missing native API: "+n);
        return (T)(object)Marshal.GetDelegateForFunctionPointer(p,typeof(T));
    }
    static bool EqualPath(string a,string b){return String.Equals(Path.GetFullPath(a),Path.GetFullPath(b),StringComparison.OrdinalIgnoreCase);}
    static HashSet<string> Mapped(Dictionary<string,string> byName,string root,bool before){
        var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        using(var self=Process.GetCurrentProcess()) foreach(ProcessModule module in self.Modules){string rel;
            if(!byName.TryGetValue(module.ModuleName,out rel))continue;
            if(before || !EqualPath(module.FileName,Path.Combine(root,rel)) || !seen.Add(rel))
                throw new InvalidOperationException("Unexpected preloaded or duplicate native module: "+rel);
        }
        return seen;
    }
    public static Dictionary<string,object> Inspect(string root,string[] members,string expectedFreeRdp,string expectedOpenSSL){
        if(!Environment.Is64BitProcess)throw new InvalidOperationException("64-bit probe required");
        root=Path.GetFullPath(root);var byName=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        foreach(string rel in members) if(rel.EndsWith(".dll",StringComparison.OrdinalIgnoreCase))byName.Add(Path.GetFileName(rel),rel);
        if(!SetDefaultDllDirectories(0x400|0x800))throw new System.ComponentModel.Win32Exception();
        IntPtr cookie=AddDllDirectory(root);if(cookie==IntPtr.Zero)throw new System.ComponentModel.Win32Exception();
        var providers=new List<IntPtr>(); UnloadProvider unload=null;
        try {
            Mapped(byName,root,true);var libraries=new Dictionary<string,IntPtr>();
            foreach(string name in core){string file=Path.Combine(root,name);var handle=LoadLibraryExW(file,IntPtr.Zero,0x100|0x400|0x800);
                if(handle==IntPtr.Zero)throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(),"Cannot load "+name);
                var path=new StringBuilder(32768);uint n=GetModuleFileNameW(handle,path,path.Capacity);
                if(n==0||n>=(uint)path.Capacity||!EqualPath(path.ToString(),file))throw new InvalidOperationException("Different module loaded: "+name);
                libraries.Add(name,handle);
            }
            IntPtr f=libraries["libfreerdp3.dll"],w=libraries["libwinpr3.dll"],c=libraries["libcrypto-3-x64.dll"];
            string rdp=Marshal.PtrToStringAnsi(Function<StringResult>(f,"freerdp_get_version_string")());
            string winpr=Marshal.PtrToStringAnsi(Function<StringResult>(w,"winpr_get_version_string")());
            string ssl=Marshal.PtrToStringAnsi(Function<VersionResult>(c,"OpenSSL_version")(0));
            if(rdp!=expectedFreeRdp||winpr!=rdp||!(ssl=="OpenSSL "+expectedOpenSSL||ssl.StartsWith("OpenSSL "+expectedOpenSSL+" ",StringComparison.Ordinal)))
                throw new InvalidOperationException("Loaded native API versions disagree with lock");
            byte[] dir=Encoding.UTF8.GetBytes(Path.Combine(root,"ossl-modules")+"\0");IntPtr p=Marshal.AllocHGlobal(dir.Length);
            try{Marshal.Copy(dir,0,p,dir.Length);if(Function<SetProviderDir>(c,"OSSL_PROVIDER_set_default_search_path")(IntPtr.Zero,p)!=1)throw new InvalidOperationException("Cannot set provider directory");}finally{Marshal.FreeHGlobal(p);}
            var load=Function<LoadProvider>(c,"OSSL_PROVIDER_load"); unload=Function<UnloadProvider>(c,"OSSL_PROVIDER_unload");
            var names=new string[]{"default","legacy"};foreach(string name in names){var h=load(IntPtr.Zero,name);if(h==IntPtr.Zero)throw new InvalidOperationException("Provider not loaded: "+name);providers.Add(h);}
            var live=Mapped(byName,root,false);foreach(string name in core.Concat(new[]{"ossl-modules/legacy.dll"}))if(!live.Contains(name))throw new InvalidOperationException("Required module not mapped from runtime: "+name);
            var config=new HashSet<string>(Marshal.PtrToStringAnsi(Function<StringResult>(f,"freerdp_get_build_config")()).Split((char[])null,StringSplitOptions.RemoveEmptyEntries));
            var enabled=new Dictionary<string,string>();foreach(string key in flags){if(!config.Contains(key+"=ON"))throw new InvalidOperationException("Missing build flag: "+key);enabled[key]="ON";}
            return new Dictionary<string,object>{{"pinnedFiles",members.Length},{"freerdp",rdp},{"winpr",winpr},{"openssl",ssl},{"loadedFromRuntime",live.OrderBy(x=>x,StringComparer.Ordinal).ToArray()},{"providers",names},{"legacyModule","ossl-modules/legacy.dll"},{"buildFlags",enabled},{"hardwareTested",false}};
        } finally {if(unload!=null)for(int i=providers.Count-1;i>=0;i--)unload(providers[i]);RemoveDllDirectory(cookie);}
    }
}
