#pragma once

#include <NetworkClient.h>

#define HTTP_CODE_OK 200

class HTTPClient {
 public:
  bool begin(NetworkClient& client, const String& url);
  void setReuse(bool);
  void setConnectTimeout(int32_t);
  void setTimeout(uint16_t);
  void setUserAgent(const String&);
  void addHeader(const char* name, const String& value);
  int GET();
  int getSize();
  NetworkClient* getStreamPtr();

 private:
  NetworkClient* client_ = nullptr;
};
