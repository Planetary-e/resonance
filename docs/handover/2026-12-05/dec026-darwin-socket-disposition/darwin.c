/* Socket-specific Darwin control. Synthetic 127.0.0.1 only; no tracing. */
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/tcp.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

static void check(int ok, const char *what) { if (!ok) { perror(what); exit(1); } }
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec+t.tv_nsec/1e9; }
static void sample(const char *name, const char *phase, int s, size_t accepted) {
  struct tcp_connection_info t = {0}; socklen_t len = sizeof(t); int queued = -1; socklen_t qlen = sizeof(queued);
  int info_error = getsockopt(s, IPPROTO_TCP, TCP_CONNECTION_INFO, &t, &len) == 0 ? 0 : errno;
  int queue_error = getsockopt(s, SOL_SOCKET, SO_NWRITE, &queued, &qlen) == 0 ? 0 : errno;
  printf("{\"control\":\"%s\",\"phase\":\"%s\",\"accepted\":%zu,\"info_errno\":%d,\"queue_errno\":%d,\"state\":%u,\"so_nwrite\":%d,\"snd_sbbytes\":%u,\"txbytes\":%llu,\"retransbytes\":%llu,\"rxbytes\":%llu}\n",name,phase,accepted,info_error,queue_error,t.tcpi_state,queued,t.tcpi_snd_sbbytes,t.tcpi_txbytes,t.tcpi_txretransmitbytes,t.tcpi_rxbytes);
}
static void reset(int s) { struct linger linger = {1,0}; check(setsockopt(s,SOL_SOCKET,SO_LINGER,&linger,sizeof(linger))==0,"linger"); close(s); }
static void control(const char *name, size_t requested, int mode) {
  int listener = socket(AF_INET, SOCK_STREAM, 0), client = socket(AF_INET, SOCK_STREAM, 0);
  check(listener >= 0 && client >= 0,"socket");
  int yes=1,receive_buffer=4096,send_buffer=8192;
  check(setsockopt(listener,SOL_SOCKET,SO_REUSEADDR,&yes,sizeof(yes))==0,"reuse");
  check(setsockopt(listener,SOL_SOCKET,SO_RCVBUF,&receive_buffer,sizeof(receive_buffer))==0,"rcvbuf");
  check(setsockopt(client,SOL_SOCKET,SO_SNDBUF,&send_buffer,sizeof(send_buffer))==0,"sndbuf");
  check(setsockopt(client,SOL_SOCKET,SO_NOSIGPIPE,&yes,sizeof(yes))==0,"nosigpipe");
  struct sockaddr_in address = {.sin_len=sizeof(address),.sin_family=AF_INET,.sin_port=htons(49189)};
  address.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
  check(bind(listener,(struct sockaddr *)&address,sizeof(address))==0,"bind");
  check(listen(listener,1)==0,"listen");
  check(connect(client,(struct sockaddr *)&address,sizeof(address))==0,"connect");
  int server=accept(listener,NULL,NULL); check(server>=0,"accept"); close(listener);
  check(fcntl(client,F_SETFL,O_NONBLOCK)==0 && fcntl(server,F_SETFL,O_NONBLOCK)==0,"nonblocking");
  sample(name,"initial",client,0);
  if (mode==3) {reset(server);server=-1;usleep(60000);}
  char *data = malloc(requested); check(data!=NULL,"malloc"); memset(data,'x',requested);
  size_t accepted=0; int failure=0;
  for (int attempt=0;accepted<requested && attempt<16;attempt++) {
    ssize_t n=send(client,data+accepted,requested-accepted,0);
    int error=n<0?errno:0;
    printf("{\"control\":\"%s\",\"phase\":\"send\",\"requested\":%zu,\"accepted\":%zd,\"errno\":%d}\n",name,requested-accepted,n,error);
    if(n<=0) {failure=error;break;} accepted+=(size_t)n;
  }
  free(data); usleep(60000); sample(name,"before_disposition",client,accepted);
  if(server>=0) sample(name,"receiver_before",server,accepted);
  size_t read_bytes=0;
  if(mode==0 || mode==2) {
    char buffer[65536]; double limit=now()+2;
    while(read_bytes<accepted && now()<limit) {
      ssize_t n=recv(server,buffer,sizeof(buffer),0);
      if(n>0)read_bytes+=(size_t)n;
      else if(n<0 && errno!=EAGAIN)check(0,"receive");
      else usleep(1000);
    }
    check(read_bytes==accepted,"bounded drain");usleep(60000);
    sample(name,"drained",client,accepted);sample(name,"receiver_drained",server,accepted);
  }
  if(mode==1 || mode==2) { reset(server);server=-1;usleep(60000);sample(name,"after_reset",client,accepted); }
  if(mode==0) { check(shutdown(client,SHUT_WR)==0,"shutdown");usleep(10000);close(server);server=-1;usleep(10000);sample(name,"after_graceful",client,accepted); }
  printf("{\"control\":\"%s\",\"phase\":\"result\",\"requested\":%zu,\"accepted\":%zu,\"application_read\":%zu,\"last_send_errno\":%d}\n",name,requested,accepted,read_bytes,failure);
  close(client);if(server>=0)close(server);
}
int main(void) {
  control("drained-24",24,0);control("drained-44",44,0);
  control("pending-drain",1048576,0);control("pending-reset",1048576,1);
  control("pending-reset-other-size",16384,1);
  control("reset-before-write",44,3);control("reset-after-emission",44,2);
  return 0;
}
