/* Optional evaluator-only synchronous per-FD observation. No writes, tracing or dup. */
#include <node_api.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#ifdef __linux__
#include <errno.h>
#include <linux/sockios.h>
#include <linux/tcp.h>
#include <netinet/in.h>
#include <stddef.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <time.h>
#endif
static napi_value error(napi_env env, const char *code) { napi_throw_error(env, code, code); return NULL; }
static int number(napi_env env, napi_value object, const char *name, uint64_t value) {
  if(value > UINT64_C(9007199254740991)) return 0;
  napi_value field; return napi_create_double(env,(double)value,&field)==napi_ok && napi_set_named_property(env,object,name,field)==napi_ok;
}
static napi_value snapshot(napi_env env, napi_callback_info cb) {
#ifndef __linux__
  (void)cb; return error(env,"native_socket_platform_unsupported");
#else
  size_t argc=1; napi_value argv[1]; int32_t fd;
  if(napi_get_cb_info(env,cb,&argc,argv,NULL,NULL)!=napi_ok || argc!=1 || napi_get_value_int32(env,argv[0],&fd)!=napi_ok || fd<0) return error(env,"native_socket_fd_invalid");
  struct tcp_info info={0}; socklen_t len=sizeof(info);
  uint64_t cookie=0; socklen_t cookie_len=sizeof(cookie); int outq=0,unsent=0,unread=0;
  struct timespec begin,end; clock_gettime(CLOCK_REALTIME,&begin);
  if(getsockopt(fd,IPPROTO_TCP,TCP_INFO,&info,&len) || len<offsetof(struct tcp_info,tcpi_bytes_retrans)+sizeof(info.tcpi_bytes_retrans)
     || getsockopt(fd,SOL_SOCKET,SO_COOKIE,&cookie,&cookie_len) || cookie_len!=sizeof(cookie)
     || ioctl(fd,SIOCOUTQ,&outq) || ioctl(fd,SIOCOUTQNSD,&unsent) || ioctl(fd,SIOCINQ,&unread)) return error(env,"native_socket_counter_unavailable");
  clock_gettime(CLOCK_REALTIME,&end);
  if(outq<0 || unsent<0 || unread<0 || (uint32_t)unsent!=info.tcpi_notsent_bytes) return error(env,"native_socket_counter_race");
  napi_value result,identity; napi_create_object(env,&result);
  char cookie_text[17]; snprintf(cookie_text,sizeof(cookie_text),"%016llx",(unsigned long long)cookie);
  napi_create_string_utf8(env,cookie_text,NAPI_AUTO_LENGTH,&identity); napi_set_named_property(env,result,"identity",identity);
#define N(name,value) if(!number(env,result,name,(uint64_t)(value))) return error(env,"native_socket_counter_overflow")
  N("state",info.tcpi_state); N("outstanding",outq); N("unsent",unsent); N("unread",unread);
  N("sentBytes",info.tcpi_bytes_sent); N("repeatedBytes",info.tcpi_bytes_retrans);
  N("receivedSequenceBytes",info.tcpi_bytes_received); N("ackedSequenceBytes",info.tcpi_bytes_acked);
  N("beforeMicros",(uint64_t)begin.tv_sec*1000000+begin.tv_nsec/1000);
  N("afterMicros",(uint64_t)end.tv_sec*1000000+end.tv_nsec/1000);
#undef N
  return result;
#endif
}
static napi_value init(napi_env env, napi_value exports) {
  napi_value method; napi_create_function(env,"snapshot",NAPI_AUTO_LENGTH,snapshot,NULL,&method);
  napi_set_named_property(env,exports,"snapshot",method); return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME,init)
