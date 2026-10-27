// CI-only synthetic Keychain control. Never enumerates items or prints secret bytes.
#include <Security/Security.h>
#include <CoreFoundation/CoreFoundation.h>
#include <stdio.h>
#include <stdbool.h>
#include <string.h>
int main(int argc,char **argv) {
 const char *prefix="com.maviso.runtime-smoke.";
 if(argc!=3||strncmp(argv[2],prefix,strlen(prefix))!=0||strlen(argv[2])<=strlen(prefix)||strlen(argv[2])>200)return 64;
 if(strcmp(argv[1],"create")&&strcmp(argv[1],"read")&&strcmp(argv[1],"delete"))return 64;
 CFStringRef service=CFStringCreateWithCString(NULL,argv[2],kCFStringEncodingUTF8);
 CFMutableDictionaryRef query=CFDictionaryCreateMutable(NULL,0,&kCFTypeDictionaryKeyCallBacks,&kCFTypeDictionaryValueCallBacks);
 CFDictionarySetValue(query,kSecClass,kSecClassGenericPassword);
 CFDictionarySetValue(query,kSecAttrService,service);
 CFDictionarySetValue(query,kSecAttrAccount,CFSTR("synthetic-runtime-probe"));
 CFDictionarySetValue(query,kSecUseAuthenticationUI,kSecUseAuthenticationUIFail);
 const unsigned char marker[]="original synthetic runtime probe";
 CFDataRef expected=CFDataCreate(NULL,marker,sizeof(marker)-1);CFTypeRef result=NULL;OSStatus status;Boolean matches=false;
 if(strcmp(argv[1],"create")==0){
  CFDictionarySetValue(query,kSecValueData,expected);status=SecItemAdd(query,NULL);
 }else if(strcmp(argv[1],"read")==0){
  CFDictionarySetValue(query,kSecReturnData,kCFBooleanTrue);CFDictionarySetValue(query,kSecMatchLimit,kSecMatchLimitOne);
  status=SecItemCopyMatching(query,&result);matches=status==errSecSuccess&&result&&CFGetTypeID(result)==CFDataGetTypeID()&&CFEqual(result,expected);
 }else status=SecItemDelete(query);
 printf("{\"status\":%d,\"syntheticValueMatches\":%s}\n",(int)status,matches?"true":"false");
 if(result)CFRelease(result);CFRelease(expected);CFRelease(query);CFRelease(service);return 0;
}
