/* Portico (MIT); links against FreeRDP 3 / WinPR. stdout is an anonymous framed pipe. */
#include <freerdp/freerdp.h>
#include <freerdp/gdi/gdi.h>
#include <freerdp/input.h>
#include <freerdp/autodetect.h>
#include <freerdp/constants.h>
#include <freerdp/client/cmdline.h>
#include <freerdp/client/channels.h>
#include <freerdp/addin.h>
#include <freerdp/settings.h>
#include <freerdp/version.h>
#include <winpr/synch.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#ifdef _WIN32
#include <io.h>
#include <fcntl.h>
#define dup _dup
#define dup2 _dup2
#define fdopen _fdopen
#else
#include <unistd.h>
#include <poll.h>
#endif
static BOOL load_channels(freerdp*i){return freerdp_client_load_addins(i->context->channels,i->context->settings);}
static int configure_card(freerdp*i,int login,int redirect){rdpSettings*s=i->context->settings;if(login&&(!freerdp_settings_set_bool(s,FreeRDP_SmartcardLogon,TRUE)||!freerdp_settings_set_string(s,FreeRDP_AuthenticationPackageList,"Kerberos")))return 0;if(redirect){const char *device[]={"smartcard"};if(freerdp_register_addin_provider(freerdp_channels_load_static_addin_entry,0)!=0||!freerdp_client_add_device_channel(s,1,device))return 0;i->LoadChannels=load_channels;}return 1;}
static FILE*out;static int dirty=1;static int sendp(uint32_t t,const void*b,uint32_t n){uint32_t h[]={t,n};return fwrite(h,1,8,out)==8&&(!n||fwrite(b,1,n,out)==n)&&fflush(out)==0;}
static char*field(size_t lim){uint32_t n;if(fread(&n,4,1,stdin)!=1||n>lim)return NULL;char*p=calloc(n+1,1);if(!p)return NULL;if(fread(p,1,n,stdin)!=n||memchr(p,0,n)){free(p);return NULL;}return p;}
static BOOL paint(rdpContext*c){(void)c;dirty=1;return TRUE;}static BOOL post(freerdp*i){if(!gdi_init(i,PIXEL_FORMAT_RGBA32))return FALSE;i->context->update->EndPaint=paint;return TRUE;}
static int cert(freerdp*i,const BYTE*b,size_t n,const char*h,UINT16 p,DWORD flags){(void)i;(void)h;(void)p;if(flags&(VERIFY_CERT_FLAG_REDIRECT|VERIFY_CERT_FLAG_GATEWAY))return 0;if(!b||!n||n>65536||!sendp(3,b,(uint32_t)n))return 0;unsigned char yes=0;return fread(&yes,1,1,stdin)==1&&yes==1?1:0;}
static int ready(void){
#ifdef _WIN32
 DWORD n=0;return PeekNamedPipe(GetStdHandle(STD_INPUT_HANDLE),NULL,0,NULL,&n,NULL)?(n>=12): -1;
#else
 struct pollfd f={0,POLLIN,0};return poll(&f,1,0)>0?((f.revents&POLLIN)?1:-1):0;
#endif
}
int main(int argc,char**argv){if(argc==2&&!strcmp(argv[1],"--version")){puts(freerdp_get_version_string());return 0;}
#ifdef _WIN32
 WSADATA ws;if(WSAStartup(MAKEWORD(2,2),&ws))return 3;
 _setmode(0,_O_BINARY);_setmode(1,_O_BINARY);
#endif
 if(argc==2&&!strcmp(argv[1],"--check-card-channels")){freerdp*i=freerdp_new();if(!i||!freerdp_context_new(i)||!configure_card(i,1,1)||!load_channels(i))return 5;rdpSettings*s=i->context->settings;if(!freerdp_settings_get_bool(s,FreeRDP_SmartcardLogon)||!freerdp_settings_get_bool(s,FreeRDP_RedirectSmartCards)||strcmp(freerdp_settings_get_string(s,FreeRDP_AuthenticationPackageList),"Kerberos"))return 6;puts("PASS FreeRDP card logon settings and RDPDR add-in load; no hardware exercised");freerdp_context_free(i);freerdp_free(i);return 0;}
 out=fdopen(dup(1),"wb");dup2(2,1);setvbuf(stdin,NULL,_IONBF,0);char*h=field(512),*u=field(1024),*d=field(1024),*pw=field(65536);uint32_t opt[3];if(!h||!u||!d||!pw||fread(opt,4,3,stdin)!=3||!opt[0]||opt[0]>65535||opt[1]<320||opt[1]>2560||opt[2]<200||opt[2]>1600)return 2;freerdp*i=freerdp_new();if(!i||!freerdp_context_new(i))return 3;rdpSettings*s=i->context->settings;
#define S(k,v) if(!freerdp_settings_set_string(s,FreeRDP_##k,v))return 3
#define U(k,v) if(!freerdp_settings_set_uint32(s,FreeRDP_##k,v))return 3
#define B(k,v) if(!freerdp_settings_set_bool(s,FreeRDP_##k,v))return 3
 UINT32 quality=CONNECTION_TYPE_AUTODETECT;int card=0,redirect=0;for(int a=1;a<argc;a++){if(!strcmp(argv[a],"--card-logon"))card=1;else if(!strcmp(argv[a],"--redirect-smartcards"))redirect=1;else if(!strcmp(argv[a],"--slow"))quality=CONNECTION_TYPE_MODEM;else if(!strcmp(argv[a],"--normal"))quality=CONNECTION_TYPE_BROADBAND_HIGH;else if(!strcmp(argv[a],"--lan"))quality=CONNECTION_TYPE_LAN;else return 2;}if(!configure_card(i,card,redirect))return 3;
 if(!freerdp_set_connection_type(s,quality))return 3;B(NetworkAutoDetect,TRUE);
 S(ServerHostname,h);S(Username,u);S(Domain,d);S(Password,pw);memset(pw,0,strlen(pw));free(pw);U(ServerPort,opt[0]);U(DesktopWidth,opt[1]);U(DesktopHeight,opt[2]);U(ColorDepth,32);B(NlaSecurity,TRUE);B(RdpSecurity,FALSE);B(TlsSecurity,FALSE);B(NegotiateSecurityLayer,TRUE);B(SoftwareGdi,TRUE);B(RedirectClipboard,FALSE);B(AuthenticationOnly,FALSE);i->PostConnect=post;B(ExternalCertificateManagement,TRUE);i->VerifyX509Certificate=cert;
 if(!freerdp_connect(i)){uint32_t e=freerdp_get_last_error(i->context);sendp(2,&e,4);return 4;}sendp(1,NULL,0);UINT64 last=GetTickCount64(),rx0=0,tx0=0;freerdp_get_stats(i->context->rdp,&rx0,&tx0,NULL,NULL);uint32_t frames=0;int running=1;while(running&&!freerdp_shall_disconnect_context(i->context)){HANDLE ev[64];DWORD n=freerdp_get_event_handles(i->context,ev,64);if(!n)break;WaitForMultipleObjects(n,ev,FALSE,12);if(!freerdp_check_event_handles(i->context))break;UINT64 now=GetTickCount64();if(now-last>=1000){UINT64 rx=0,tx=0,ms=now-last;rdpAutoDetect*a=autodetect_get(i->context);if(freerdp_get_stats(i->context->rdp,&rx,&tx,NULL,NULL)){uint32_t m[]={(uint32_t)((rx-rx0)*1000/ms),(uint32_t)((tx-tx0)*1000/ms),a?a->netCharAverageRTT:0,a?a->netCharBandwidth:0,(uint32_t)(frames*1000ULL/ms)};if(!sendp(6,m,sizeof(m)))break;rx0=rx;tx0=tx;}frames=0;last=now;}int r;while((r=ready())>0){uint32_t cmd[3];if(fread(cmd,4,3,stdin)!=3){running=0;break;}rdpInput*in=i->context->input;if(cmd[0]==0){running=0;break;}if(cmd[0]==1){rdpGdi*g=i->context->gdi;if(dirty&&g&&g->primary_buffer&&g->width>0&&g->width<=2560&&g->height>0&&g->height<=1600){uint32_t dims[]={g->width,g->height},hdr[]={4,8+4*dims[0]*dims[1]};fwrite(hdr,4,2,out);fwrite(dims,4,2,out);for(uint32_t y=0;y<dims[1];y++)fwrite(g->primary_buffer+y*g->stride,4,dims[0],out);fflush(out);frames++;dirty=0;}else sendp(5,NULL,0);}else if(cmd[0]==2){if(!freerdp_input_send_mouse_event(in,(UINT16)cmd[1],(UINT16)(cmd[2]>>16),(UINT16)cmd[2]))running=0;}else if(cmd[0]==3){if(!freerdp_input_send_keyboard_event_ex(in,cmd[1]!=0,FALSE,cmd[2]))running=0;}else if(cmd[0]==4){if(!freerdp_input_send_unicode_keyboard_event(in,cmd[1]?0:KBD_FLAGS_RELEASE,(UINT16)cmd[2]))running=0;}}if(r<0)break;}freerdp_disconnect(i);gdi_free(i);freerdp_context_free(i);freerdp_free(i);return 0;}
