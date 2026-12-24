#include "hw_audio.h"

#include "config.h"
#include "nova_tone.h"

#if NOVA_AUDIO == NOVA_AUDIO_I2S
#include <ESP_I2S.h>
#endif

void Audio::submit(const Request& request) {
  if (!mutex_) return;
  xSemaphoreTake(mutex_, portMAX_DELAY);
  const uint32_t generation = request_.generation + 1;
  request_ = request;
  request_.generation = generation;
  xSemaphoreGive(mutex_);
}

Audio::Request Audio::current() {
  xSemaphoreTake(mutex_, portMAX_DELAY);
  const Request copy = request_;
  xSemaphoreGive(mutex_);
  return copy;
}

void Audio::playAlarm(nova::Tone tone, int rampSeconds, int volumePct) {
  Request r;
  r.stop = false;
  r.loop = true;
  r.tone = tone;
  r.ramp = rampSeconds;
  r.volume = volumePct;
  submit(r);
}

void Audio::playOnce(nova::Tone tone, int volumePct) {
  Request r;
  r.stop = false;
  r.loop = false;
  r.tone = tone;
  r.volume = volumePct;
  submit(r);
}

void Audio::stop() {
  Request r;
  r.stop = true;
  submit(r);
}

bool Audio::playing() const { return playing_; }

void Audio::setBackgroundNoise(int volumePct) { noiseLevel_ = constrain(volumePct, 0, 100); }

void Audio::release(bool released) {
  if (released) stop();
  released_ = released;
  // The task needs a moment to close the amplifier clock, and the Bluetooth speaker wants these pins next.
  for (int i = 0; released && pinsInUse_ && i < 40; i++) delay(5);
}

// While the pins belong to the Bluetooth speaker a request cannot be played, and it must not come out later either.
uint32_t Audio::skipRequestsWhileReleased(uint32_t seen) {
  const uint32_t latest = current().generation;
  return released_ ? latest : seen;  // the flag is read second, so a request made right after release(false) is kept
}

void Audio::begin() {
#if NOVA_AUDIO != NOVA_AUDIO_NONE
  if (mutex_) return;  // already started
  mutex_ = xSemaphoreCreateMutex();
  if (!mutex_) return;
  // The sample buffers in run() use about 1.8 KB of the stack, and a driver error message needs room too.
  xTaskCreatePinnedToCore(taskEntry, "nova-audio", 6144, this, 2, nullptr, 1);
#endif
}

void Audio::taskEntry(void* self) {
  static_cast<Audio*>(self)->run();
  vTaskDelete(nullptr);
}

#if NOVA_AUDIO == NOVA_AUDIO_I2S

static const uint32_t kSampleRate = 22050;

// A begin() that fails half way can leave a driver behind, so it is closed again before the next try.
static bool openI2s(I2SClass& i2s) {
  i2s.setPins(PIN_I2S_BCLK, PIN_I2S_LRC, PIN_I2S_DIN);
  if (i2s.begin(I2S_MODE_STD, kSampleRate, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO)) return true;
  i2s.end();
  return false;
}

// Without a clock the amplifier inputs float and can pick up noise, so hold them low.
static void parkPins() {
  const uint8_t pins[] = {PIN_I2S_BCLK, PIN_I2S_LRC, PIN_I2S_DIN};
  for (uint8_t pin : pins) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
  }
}

static void closeI2s(I2SClass& i2s) {
  i2s.end();
  parkPins();
}

void Audio::run() {
  static const size_t kFrames = 256;
  I2SClass i2s;
  nova::ToneGenerator generator;
  nova::NoiseGenerator noise;
  bool open = false;
  bool parked = false;
  int quietBlocks = 0;
  uint32_t seen = 0;
  int16_t mono[kFrames];
  int16_t stereo[kFrames * 2];

  for (;;) {
    if (released_) {
      if (open) {
        closeI2s(i2s);
        open = false;
      }
      pinsInUse_ = false;
      generator = nova::ToneGenerator();  // so no old sound comes out when the pins come back
      noise = nova::NoiseGenerator();
      seen = skipRequestsWhileReleased(seen);
      playing_ = false;
      parked = false;
      vTaskDelay(pdMS_TO_TICKS(50));
      continue;
    }

    if (!parked) {  // the pins float after power-up, and the Bluetooth speaker leaves them in any state
      parkPins();
      parked = true;
    }

    const Request request = current();
    if (request.generation != seen) {
      seen = request.generation;
      if (request.stop) generator.stop();
      else {
        generator.start(request.tone, request.ramp, request.volume, request.loop, kSampleRate);
        playing_ = true;
      }
    }

    noise.setLevel(noiseLevel_);
    if (generator.finished()) playing_ = false;
    if (generator.finished() && !noise.active()) {
      // Keep the amplifier fed for a moment, then stop the clock so it goes quiet.
      if (open && ++quietBlocks > 10) {
        closeI2s(i2s);
        open = false;
        pinsInUse_ = false;
      }
      vTaskDelay(pdMS_TO_TICKS(20));
      continue;
    }
    quietBlocks = 0;

    if (!open) {
      pinsInUse_ = true;  // said before the pins are touched, so a release() at this moment waits for us
      if (released_) continue;
      open = openI2s(i2s);
      pinsInUse_ = open;
      if (!open) {
        vTaskDelay(pdMS_TO_TICKS(200));
        continue;
      }
    }

    generator.render(mono, kFrames);
    noise.mixInto(mono, kFrames, kSampleRate);
    for (size_t i = 0; i < kFrames; i++) {
      stereo[2 * i] = mono[i];
      stereo[2 * i + 1] = mono[i];
    }
    const size_t written = i2s.write(reinterpret_cast<uint8_t*>(stereo), sizeof stereo);
    if (written < sizeof stereo) {
      // The driver stopped taking data (for example another module took the pins). Start again, and never spin.
      closeI2s(i2s);
      open = false;
      pinsInUse_ = false;
      vTaskDelay(pdMS_TO_TICKS(100));
    }
  }
}

#elif NOVA_AUDIO == NOVA_AUDIO_BUZZER

// ledcWriteTone() leaves the channel at 10 bits (0-1023), and a passive buzzer is loudest at half of that.
static const uint32_t kBuzzerFullDuty = 512;

// ledcWriteTone() restarts the PWM timer, so it only runs when the pitch changes.
static void buzzerPlay(uint32_t& playingHz, uint32_t hz, uint32_t duty) {
  if (hz != playingHz) {
    ledcWriteTone(PIN_BUZZER, hz);
    playingHz = hz;
  }
  ledcWrite(PIN_BUZZER, duty);
}

void Audio::run() {
  ledcAttach(PIN_BUZZER, 2000, 8);
  ledcWriteTone(PIN_BUZZER, 0);
  uint32_t playingHz = 0;

  uint32_t seen = 0;
  bool active = false, loop = false;
  const nova::ToneStep* steps = nullptr;
  size_t count = 0, index = 0;
  uint32_t stepStart = 0, startedAt = 0;
  int volume = 80, ramp = 0;

  for (;;) {
    if (released_) {
      buzzerPlay(playingHz, 0, 0);
      active = false;
      playing_ = false;
      seen = skipRequestsWhileReleased(seen);
      vTaskDelay(pdMS_TO_TICKS(50));
      continue;
    }

    const Request request = current();
    if (request.generation != seen) {
      seen = request.generation;
      if (request.stop) {
        active = false;
      } else {
        steps = nova::tonePattern(request.tone, count);
        index = 0;
        stepStart = startedAt = millis();
        loop = request.loop;
        volume = constrain(request.volume, 0, 100);
        ramp = request.ramp;
        active = true;
        playing_ = true;
      }
    }

    if (!active) {
      buzzerPlay(playingHz, 0, 0);
      playing_ = false;
      vTaskDelay(pdMS_TO_TICKS(20));
      continue;
    }

    const uint32_t now = millis();
    const nova::ToneStep& step = steps[index];
    if (step.startHz == 0) {
      buzzerPlay(playingHz, 0, 0);
    } else {
      const float t = step.ms ? min(1.0f, static_cast<float>(now - stepStart) / static_cast<float>(step.ms)) : 0.0f;
      const uint32_t hz = step.startHz + static_cast<int32_t>((static_cast<int>(step.endHz) - step.startHz) * t);
      float gain = volume / 100.0f;
      if (ramp > 0) {
        const float progress = min(1.0f, static_cast<float>(now - startedAt) / (ramp * 1000.0f));
        gain *= 0.12f + 0.88f * progress;
      }
      buzzerPlay(playingHz, hz, static_cast<uint32_t>(kBuzzerFullDuty * gain));
    }

    vTaskDelay(pdMS_TO_TICKS(10));
    if (static_cast<uint32_t>(millis() - stepStart) >= step.ms) {
      stepStart = millis();
      if (++index >= count) {
        if (loop) index = 0;
        else active = false;
      }
    }
  }
}

#else

void Audio::run() {}

#endif
