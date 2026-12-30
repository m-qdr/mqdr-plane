#include "yaml_parser.h"
#include <iostream>
#include <iterator>
static bool next(void*) {return true;}
static bool key(void*,const char*s,uint8_t n){std::cout<<"K "<<std::string(s,n)<<"\n";return true;}
static void val(void*,const char*s,uint16_t n){std::cout<<"V "<<std::string(s,n)<<"\n";}
int main(){
  YamlParserCalls calls={next,next,next,key,val};
  YamlParser p;
  p.init(&calls,nullptr);
  std::string text((std::istreambuf_iterator<char>(std::cin)),{});
  return p.parse(text.data(),text.size())==YamlParser::STRING_OVERFLOW;
}
