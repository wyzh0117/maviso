// Synthetic bind-only probe. All socket names are generated beneath the test's private temp base.
#include <sys/socket.h>
#include <sys/un.h>
#include <netinet/in.h>
#include <unistd.h>
#include <stdio.h>
#include <string.h>
#include <errno.h>
static int unix_bind(const char *prefix,int *error) {
 struct sockaddr_un address={0};address.sun_family=AF_UNIX;
 snprintf(address.sun_path,sizeof(address.sun_path),"%s/maviso-bind-%ld.sock",prefix,(long)getpid());
 int fd=socket(AF_UNIX,SOCK_STREAM,0),ok=fd>=0&&bind(fd,(struct sockaddr*)&address,sizeof(address))==0;
 *error=ok?0:errno;
 if(fd>=0){close(fd);}
 if(ok){unlink(address.sun_path);}
 return ok;
}
int main(int argc,char **argv) {
 if(argc!=2||(strcmp(argv[1],"allowed")&&strcmp(argv[1],"denied")))return 64;
 int localError=0,outsideError=0;
 int local=unix_bind(".",&localError),outside=unix_bind("..",&outsideError);
 struct sockaddr_in address={0};address.sin_family=AF_INET;address.sin_addr.s_addr=htonl(INADDR_LOOPBACK);address.sin_port=0;
 int fd=socket(AF_INET,SOCK_STREAM,0),tcp=fd>=0&&bind(fd,(struct sockaddr*)&address,sizeof(address))==0;if(fd>=0)close(fd);
 printf("{\"jobUnixBindAllowed\":%s,\"outsideUnixBindAllowed\":%s,\"tcpBindAllowed\":%s,\"jobUnixErrno\":%d,\"outsideUnixErrno\":%d}\n",local?"true":"false",outside?"true":"false",tcp?"true":"false",localError,outsideError);
 return strcmp(argv[1],"denied")==0 ? (!local||outside||tcp) : (!local||!outside||!tcp);
}
