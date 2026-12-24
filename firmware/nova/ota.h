// Downloads a new firmware image from the Nova Hub server and installs it into the other app partition.
// The download runs in a task of its own (the network task is paused meanwhile, see Net::pauseSync), so
// the main loop keeps drawing the progress. All methods may be called from the main loop.
#pragma once

#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>

#include <string>

#include "nova_ota.h"

enum class OtaState : uint8_t {
  Idle,
  Running,
  Done,    // the image is installed, the Nova only has to restart
  Failed,  // nothing was changed; error / errorText say why
};

struct OtaStatus {
  OtaState state = OtaState::Idle;
  uint32_t received = 0, total = 0;
  nova::OtaError error = nova::OtaError::None;
  std::string errorText;  // at most 32 characters of printable ASCII
  int percent() const { return nova::otaPercent(received, total); }
};

class Ota {
 public:
  // Can this image be installed here? Checks what start() checks (server, clock, a free app partition that is
  // big enough) without starting anything. Returns None, NoServer, NoClock, NoSlot, NoSpace or Busy.
  nova::OtaError check(const nova::FirmwareRequest& request, const std::string& serverUrl, const std::string& token);
  // Starts the download from <serverUrl>/api/esp32/firmware/nova.bin with the device token. Returns None when the
  // task started, otherwise the reason check() gives (or NoMemory); then status() stays Idle.
  nova::OtaError start(const nova::FirmwareRequest& request, const std::string& serverUrl, const std::string& token);
  OtaStatus status();
  // Ends a running download as soon as possible; it then fails with Cancelled.
  void cancel();
  // The caller has seen Done or Failed: back to Idle.
  void reset();
  // Tells the bootloader that this image works, so it is not rolled back. Does nothing when the image is not
  // waiting for that (cable-flashed, or already confirmed).
  void confirmImage();

 private:
  struct Job;
  static void taskMain(void* job);
  void run(Job& job);
  nova::OtaError download(Job& job, int& httpCode);
  void finish(OtaState state, nova::OtaError error, const std::string& text);
  void progress(uint32_t received, uint32_t total);

  SemaphoreHandle_t lock_ = nullptr;
  OtaStatus status_;
  volatile bool cancel_ = false;
};
