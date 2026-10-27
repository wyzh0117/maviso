// Synthetic CI-only reproduction of LibreOffice MacSpellChecker's AppKit bootstrap.
#import <AppKit/AppKit.h>
#include <stdio.h>
int main(void) {
 @autoreleasepool {
  fprintf(stderr,"appkit-stage=before-NSApplicationLoad\n");
  BOOL loaded=NSApplicationLoad();
  fprintf(stderr,"appkit-stage=after-NSApplicationLoad\n");
  printf("{\"appKitLoaded\":%s}\n",loaded?"true":"false");
  return loaded?0:1;
 }
}
