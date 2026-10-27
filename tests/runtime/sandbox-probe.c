// Synthetic self-contained probe: no real credentials or user documents are read.
#include <sys/socket.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <mach/mach.h>
#include <servers/bootstrap.h>
int main(int argc,char **argv) {
 setbuf(stderr,NULL);fprintf(stderr,"probe-stage=main\n");
 if(argc!=6)return 64;
 int denied=strcmp(argv[1],"denied")==0;
 int r=open(argv[2],O_RDONLY), read_ok=r>=0;if(r>=0)close(r);
 fprintf(stderr,"probe-stage=external-read\n");
 int w=open(argv[3],O_WRONLY|O_CREAT|O_TRUNC,0600), write_ok=w>=0;if(w>=0)close(w);
 fprintf(stderr,"probe-stage=external-write\n");
 int local=open(argv[4],O_WRONLY|O_CREAT|O_TRUNC,0600);if(local<0)return 12;write(local,"positive-control",16);close(local);
 fprintf(stderr,"probe-stage=job-write\n");
 int sock=socket(AF_INET,SOCK_STREAM,0);struct sockaddr_in sa={0};sa.sin_family=AF_INET;sa.sin_port=htons(atoi(argv[5]));inet_pton(AF_INET,"127.0.0.1",&sa.sin_addr);int net_ok=sock>=0&&connect(sock,(struct sockaddr*)&sa,sizeof(sa))==0;if(sock>=0)close(sock);
 fprintf(stderr,"probe-stage=network\n");
 mach_port_t service=MACH_PORT_NULL;kern_return_t keychain=bootstrap_look_up(bootstrap_port,"com.apple.securityd",&service);if(service!=MACH_PORT_NULL)mach_port_deallocate(mach_task_self(),service);
 fprintf(stderr,"probe-stage=keychain-lookup\n");
 printf("{\"externalReadAllowed\":%s,\"externalWriteAllowed\":%s,\"networkAllowed\":%s,\"keychainLookupAllowed\":%s,\"jobWriteAllowed\":true}\n",read_ok?"true":"false",write_ok?"true":"false",net_ok?"true":"false",keychain==KERN_SUCCESS?"true":"false");
 if(denied)return read_ok||write_ok||net_ok||keychain==KERN_SUCCESS?1:0;
 return read_ok&&write_ok&&net_ok?0:2;
}
