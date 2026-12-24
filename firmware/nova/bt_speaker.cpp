// Bluetooth speaker: the phone plays its sound through the amplifier (an A2DP sink).
// The real code is built only with NOVA_BT_SPEAKER 1 and the I2S amplifier, otherwise begin() just returns false.
#include "bt_speaker.h"

#include "config.h"

#if NOVA_BT_SPEAKER && NOVA_AUDIO == NOVA_AUDIO_I2S

#include <ESP_I2S.h>

#include <atomic>
#include <cstring>

#include "esp32-hal-alloc-bt-classic-mem.h"  // without it the core frees the Classic Bluetooth memory at boot
#include "esp32-hal-bt.h"
#include "esp_a2dp_api.h"
#include "esp_avrc_api.h"
#include "esp_bt_main.h"
#include "esp_gap_bt_api.h"
#include "freertos/stream_buffer.h"

namespace {

const size_t kRingBytes = 24 * 1024;  // about 140 ms of sound
const size_t kWakeBytes = 8 * 1024;   // an empty ring lets the sound task sleep until this much has arrived
const size_t kBlockBytes = 1024;
const uint32_t kQuietCloseMs = 1000;  // after this long without sound the I2S clock stops and the amplifier goes quiet
const int kStartVolume = 64;          // 0..127, what a phone is told when it asks. Some copy it, so not full
const int kNoVolume = -1;             // the phone does not use absolute volume, it scales the sound itself
const int kGainBits = 14;
const int kGainOne = 1 << kGainBits;
const int kStartWaitMs = 1000;  // the A2DP profile reports "started" long before this
const int kStopWaitMs = 3000;   // a live phone link is closed first, that can take a moment
const int kHangUpWaitMs = 500;

// Written by the Bluetooth task, read by loop() and the sound task.
std::atomic<bool> phoneConnected{false};
std::atomic<uint32_t> sampleRate{44100};
std::atomic<int> streamChannels{2};
std::atomic<int> phoneVolume{kNoVolume};
std::atomic<bool> stackUp{false};
std::atomic<bool> a2dpUp{false};
std::atomic<bool> soundStop{false};
std::atomic<bool> soundDone{true};

StreamBufferHandle_t soundRing = nullptr;
esp_bd_addr_t phoneAddress = {0};
bool avrcStarted = false, a2dpStarted = false;  // only begin() and end() touch these

// ---- Sound: ring buffer -> volume -> I2S ----------------------------------------------------

int gainFromVolume(int volume) {
  if (volume == kNoVolume) return kGainOne;
  volume = volume < 0 ? 0 : (volume > 127 ? 127 : volume);
  return volume * kGainOne / 127;
}

void applyGain(int16_t* samples, size_t count, int gain) {
  if (gain >= kGainOne) return;
  for (size_t i = 0; i < count; i++) samples[i] = static_cast<int16_t>((samples[i] * gain) >> kGainBits);
}

// Without a clock the amplifier inputs float and can pick up noise, so hold them low (Audio does the same).
void holdPinsLow() {
  const uint8_t pins[] = {PIN_I2S_BCLK, PIN_I2S_LRC, PIN_I2S_DIN};
  for (uint8_t pin : pins) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
  }
}

// The I2S output. It is open only while sound plays, so the amplifier is quiet in between.
class Amplifier {
 public:
  bool isOpen() const { return rate_ != 0; }
  bool isOpenFor(uint32_t rate, int channels) const { return rate_ == rate && channels_ == channels; }

  bool open(uint32_t rate, int channels) {
    i2s_.end();
    i2s_.setPins(PIN_I2S_BCLK, PIN_I2S_LRC, PIN_I2S_DIN);
    const i2s_slot_mode_t slots = channels == 1 ? I2S_SLOT_MODE_MONO : I2S_SLOT_MODE_STEREO;
    const bool opened = i2s_.begin(I2S_MODE_STD, rate, I2S_DATA_BIT_WIDTH_16BIT, slots);
    rate_ = opened ? rate : 0;
    channels_ = opened ? channels : 0;
    return opened;
  }

  void close() {
    i2s_.end();
    rate_ = 0;
    channels_ = 0;
    holdPinsLow();
  }

  void write(const int16_t* samples, size_t bytes) { i2s_.write(reinterpret_cast<const uint8_t*>(samples), bytes); }

 private:
  I2SClass i2s_;
  uint32_t rate_ = 0;
  int channels_ = 0;
};

// While a phone is connected nobody else can see or reach the speaker, like in the Espressif example.
// This happens here because the Bluetooth callbacks must not call into the stack themselves.
void followConnection(bool& phoneWasConnected) {
  const bool connected = phoneConnected;
  if (connected == phoneWasConnected || !stackUp) return;
  phoneWasConnected = connected;
  esp_bt_gap_set_scan_mode(connected ? ESP_BT_NON_CONNECTABLE : ESP_BT_CONNECTABLE,
                           connected ? ESP_BT_NON_DISCOVERABLE : ESP_BT_GENERAL_DISCOVERABLE);
}

void playSound() {
  Amplifier amplifier;
  bool phoneWasConnected = false;
  uint32_t lastSoundMs = millis();
  int16_t block[kBlockBytes / sizeof(int16_t)];

  while (!soundStop) {
    followConnection(phoneWasConnected);
    const size_t got = xStreamBufferReceive(soundRing, block, sizeof block, pdMS_TO_TICKS(100));
    if (got == 0) {
      if (amplifier.isOpen() && millis() - lastSoundMs >= kQuietCloseMs) amplifier.close();
      continue;
    }
    lastSoundMs = millis();

    const uint32_t rate = sampleRate;
    const int channels = streamChannels;
    if (!amplifier.isOpenFor(rate, channels) && !amplifier.open(rate, channels)) {
      vTaskDelay(pdMS_TO_TICKS(200));  // do not hammer a refusing driver
      continue;
    }
    applyGain(block, got / sizeof(int16_t), gainFromVolume(phoneVolume));
    amplifier.write(block, got);
  }
  amplifier.close();
}

void soundTask(void*) {
  playSound();
  soundDone = true;
  vTaskDelete(nullptr);
}

bool startSound() {
  soundRing = xStreamBufferCreate(kRingBytes, kWakeBytes);
  if (soundRing == nullptr) {
    Serial.println("[bt] not enough memory for the sound buffer");
    return false;
  }
  sampleRate = 44100;
  streamChannels = 2;
  phoneVolume = kNoVolume;
  phoneConnected = false;
  a2dpUp = false;
  soundStop = false;
  soundDone = false;
  // Above loop() and Audio: the I2S buffers hold only about 30 ms, so this task must never wait for them.
  if (xTaskCreatePinnedToCore(soundTask, "nova-bt-sound", 5120, nullptr, 3, nullptr, 1) != pdPASS) {
    vStreamBufferDelete(soundRing);
    soundRing = nullptr;
    soundDone = true;
    return false;
  }
  return true;
}

void stopSound() {
  soundStop = true;
  for (int i = 0; i < 150 && !soundDone; i++) vTaskDelay(pdMS_TO_TICKS(10));
  if (!soundDone) return;  // a stuck task still reads the ring: keep the memory, a leak beats a crash
  vStreamBufferDelete(soundRing);
  soundRing = nullptr;
}

// ---- Bluetooth callbacks: they run in the Bluetooth task, so they must be quick ----------------

// This is the old callback that gives decoded sound; the new one gives raw SBC frames.
void onSound(const uint8_t* data, uint32_t length) {
  const uint32_t frameBytes = 2u * static_cast<uint32_t>(streamChannels);  // 16 bits per channel
  length -= length % frameBytes;  // whole frames only, a split stereo frame would swap left and right for good
  if (soundRing == nullptr || length == 0) return;
  if (xStreamBufferSpacesAvailable(soundRing) < length) return;  // full: drop this piece instead of blocking
  xStreamBufferSend(soundRing, data, length, 0);
}

void onPairing(esp_bt_gap_cb_event_t event, esp_bt_gap_cb_param_t* param) {
  if (event == ESP_BT_GAP_CFM_REQ_EVT) {
    esp_bt_gap_ssp_confirm_reply(param->cfm_req.bda, true);
  } else if (event == ESP_BT_GAP_AUTH_CMPL_EVT) {
    Serial.printf("[bt] pairing %s\n", param->auth_cmpl.stat == ESP_BT_STATUS_SUCCESS ? "done" : "failed");
  }
}

// The phone's volume slider arrives here as "absolute volume", 0..127.
void onVolume(esp_avrc_tg_cb_event_t event, esp_avrc_tg_cb_param_t* param) {
  if (event == ESP_AVRC_TG_SET_ABSOLUTE_VOLUME_CMD_EVT) {
    phoneVolume = param->set_abs_vol.volume;
  } else if (event == ESP_AVRC_TG_REGISTER_NOTIFICATION_EVT && param->reg_ntf.event_id == ESP_AVRC_RN_VOLUME_CHANGE) {
    if (phoneVolume == kNoVolume) phoneVolume = kStartVolume;  // this phone uses absolute volume, so we scale from now on
    esp_avrc_rn_param_t now;
    now.volume = static_cast<uint8_t>(phoneVolume);
    esp_avrc_tg_send_rn_rsp(ESP_AVRC_RN_VOLUME_CHANGE, ESP_AVRC_RN_RSP_INTERIM, &now);
  }
}

// The SBC settings carry the sample rate and the channel mode as one bit each.
uint32_t rateOf(const esp_a2d_mcc_t& codec) {
  if (codec.type != ESP_A2D_MCT_SBC) return 44100;
  const uint8_t bits = codec.cie.sbc_info.samp_freq;
  if (bits & ESP_A2D_SBC_CIE_SF_48K) return 48000;
  if (bits & ESP_A2D_SBC_CIE_SF_32K) return 32000;
  if (bits & ESP_A2D_SBC_CIE_SF_16K) return 16000;
  return 44100;
}

int channelsOf(const esp_a2d_mcc_t& codec) {
  if (codec.type != ESP_A2D_MCT_SBC) return 2;
  return (codec.cie.sbc_info.ch_mode & ESP_A2D_SBC_CIE_CH_MODE_MONO) ? 1 : 2;
}

void onPhone(esp_a2d_cb_event_t event, esp_a2d_cb_param_t* param) {
  if (event == ESP_A2D_AUDIO_CFG_EVT) {
    sampleRate = rateOf(param->audio_cfg.mcc);
    streamChannels = channelsOf(param->audio_cfg.mcc);
    Serial.printf("[bt] sound at %u Hz, %d channel(s)\n", static_cast<unsigned>(sampleRate), static_cast<int>(streamChannels));
  } else if (event == ESP_A2D_CONNECTION_STATE_EVT) {
    const esp_a2d_connection_state_t state = param->conn_stat.state;
    if (state == ESP_A2D_CONNECTION_STATE_CONNECTED) {
      memcpy(phoneAddress, param->conn_stat.remote_bda, sizeof phoneAddress);
      phoneConnected = true;
      Serial.println("[bt] phone connected");
    } else if (state == ESP_A2D_CONNECTION_STATE_DISCONNECTED) {
      phoneConnected = false;
      phoneVolume = kNoVolume;
      Serial.println("[bt] phone disconnected");
    }
  } else if (event == ESP_A2D_PROF_STATE_EVT) {
    a2dpUp = param->a2d_prof_stat.init_state == ESP_A2D_INIT_SUCCESS;
  }
}

// ---- Bluetooth start and stop -----------------------------------------------------------------

bool succeeded(esp_err_t result, const char* step) {
  if (result == ESP_OK) return true;
  Serial.printf("[bt] %s failed: %s\n", step, esp_err_to_name(result));
  return false;
}

// The stack calls only queue their work; a callback sets the flag when the work is really done.
bool waitFor(const std::atomic<bool>& flag, bool wanted, int maxMs) {
  for (int waited = 0; flag != wanted && waited < maxMs; waited += 10) vTaskDelay(pdMS_TO_TICKS(10));
  return flag == wanted;
}

// Optional: without it the phone scales the sound itself, which also works.
void startVolumeControl() {
  if (esp_avrc_tg_register_callback(onVolume) != ESP_OK || esp_avrc_tg_init() != ESP_OK) return;
  avrcStarted = true;
  esp_avrc_rn_evt_cap_mask_t events = {0};
  esp_avrc_rn_evt_bit_mask_operation(ESP_AVRC_BIT_MASK_OP_SET, &events, ESP_AVRC_RN_VOLUME_CHANGE);
  esp_avrc_tg_set_rn_evt_cap(&events);
}

bool startPhoneAudio() {
  if (!succeeded(esp_a2d_register_callback(onPhone), "a2dp callback")) return false;
  if (!succeeded(esp_a2d_sink_init(), "a2dp init")) return false;
  a2dpStarted = true;
  if (!succeeded(esp_a2d_sink_register_data_callback(onSound), "a2dp sound callback")) return false;
  if (waitFor(a2dpUp, true, kStartWaitMs)) return true;
  Serial.println("[bt] a2dp did not start");
  return false;
}

// The profile cleans up after its link has closed. Stopping the stack before that makes the next a2dp init fail.
void stopPhoneAudio() {
  if (esp_a2d_sink_deinit() != ESP_OK) return;
  if (!waitFor(a2dpUp, false, kStopWaitMs)) Serial.println("[bt] a2dp did not stop in time");
}

bool startStack(const char* name) {
  if (!btStartMode(BT_MODE_CLASSIC_BT)) {
    Serial.println(btMemReleased(BT_MODE_CLASSIC_BT) ? "[bt] the core freed the Classic Bluetooth memory at boot"
                                                     : "[bt] the Bluetooth controller did not start");
    return false;
  }
  if (!succeeded(esp_bluedroid_init(), "bluedroid init")) return false;
  if (!succeeded(esp_bluedroid_enable(), "bluedroid enable")) return false;

  succeeded(esp_bt_gap_register_callback(onPairing), "pairing callback");
  esp_bt_io_cap_t noScreenNoKeys = ESP_BT_IO_CAP_NONE;  // the phone only asks "pair?", there is no code to compare
  succeeded(esp_bt_gap_set_security_param(ESP_BT_SP_IOCAP_MODE, &noScreenNoKeys, sizeof noScreenNoKeys), "pairing mode");
  succeeded(esp_bt_gap_set_device_name(name), "device name");

  startVolumeControl();  // AVRCP has to start before A2DP
  if (!startPhoneAudio()) return false;
  if (!succeeded(esp_bt_gap_set_scan_mode(ESP_BT_CONNECTABLE, ESP_BT_GENERAL_DISCOVERABLE), "scan mode")) return false;
  stackUp = true;
  return true;
}

// Closing the link properly lets the phone notice at once instead of after its timeout.
void hangUp() {
  if (!phoneConnected) return;
  esp_a2d_sink_disconnect(phoneAddress);
  waitFor(phoneConnected, false, kHangUpWaitMs);
}

// Undoes startStack() backwards. The memory goes back to the heap, but is not given up for good, so Bluetooth can start again.
void stopStack() {
  if (avrcStarted) esp_avrc_tg_deinit();
  if (a2dpStarted) stopPhoneAudio();
  avrcStarted = a2dpStarted = false;
  const esp_bluedroid_status_t host = esp_bluedroid_get_status();
  if (host == ESP_BLUEDROID_STATUS_ENABLED) succeeded(esp_bluedroid_disable(), "bluedroid disable");
  if (host != ESP_BLUEDROID_STATUS_UNINITIALIZED) succeeded(esp_bluedroid_deinit(), "bluedroid deinit");
  if (!btStop()) Serial.println("[bt] the controller did not stop");
}

}  // namespace

bool BtSpeaker::begin(const char* deviceName) {
  if (active_) return true;
  if (!startSound()) return false;
  if (!startStack(deviceName)) {
    stopStack();
    stopSound();
    return false;
  }
  active_ = true;
  Serial.printf("[bt] \"%s\" is ready, free heap %u\n", deviceName, static_cast<unsigned>(ESP.getFreeHeap()));
  return true;
}

void BtSpeaker::end() {
  if (!active_) return;
  active_ = false;
  stackUp = false;
  esp_bt_gap_set_scan_mode(ESP_BT_NON_CONNECTABLE, ESP_BT_NON_DISCOVERABLE);  // no phone may reconnect while we shut down
  hangUp();
  stopStack();
  stopSound();
  phoneConnected = false;
  Serial.printf("[bt] stopped, free heap %u\n", static_cast<unsigned>(ESP.getFreeHeap()));
}

bool BtSpeaker::connected() const { return active_ && phoneConnected; }

#else

bool BtSpeaker::begin(const char*) { return false; }
void BtSpeaker::end() {}
bool BtSpeaker::connected() const { return false; }

#endif
