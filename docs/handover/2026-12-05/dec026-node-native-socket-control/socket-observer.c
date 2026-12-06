/* Reads only the exact Node net.Socket duplicated as inherited descriptor 3. */
#include <errno.h>
#include <linux/sockios.h>
#include <linux/tcp.h>
#include <netinet/in.h>
#include <stdio.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <unistd.h>
int main(int argc, char **argv) {
  const int fd=3; int queue=-1,unsent=-1;
  if(argc==2 && !strcmp(argv[1],"configure")) {
    int size=8192;
    if(setsockopt(fd,SOL_SOCKET,SO_SNDBUF,&size,sizeof(size))) {perror("setsockopt");return 1;}
  }
  struct tcp_info info={0}; socklen_t len=sizeof(info);
  if(getsockopt(fd,IPPROTO_TCP,TCP_INFO,&info,&len)||ioctl(fd,SIOCOUTQ,&queue)||ioctl(fd,SIOCOUTQNSD,&unsent)) {perror("native observation");return 1;}
  if(len < 216 || unsent != (int)info.tcpi_notsent_bytes) return 2;
  printf("{\"state\":%u,\"outq\":%d,\"unsent\":%d,\"tcp_notsent_bytes\":%u,\"bytes_acked\":%llu,\"bytes_sent\":%llu,\"bytes_retrans\":%llu,\"unacked_segments\":%u,\"tcp_info_length\":%u}\n",info.tcpi_state,queue,unsent,info.tcpi_notsent_bytes,(unsigned long long)info.tcpi_bytes_acked,(unsigned long long)info.tcpi_bytes_sent,(unsigned long long)info.tcpi_bytes_retrans,info.tcpi_unacked,len);
  return 0;
}
