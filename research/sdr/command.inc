    /* MQDR1: fixed receive-only bench experiment, no GPIO commands. */
    if (strcmp(line, "MQDR1")) {
        reply("ERR MQDR1 only\n");
        return;
    }
    frequency_mhz = 2441;
    rx_ready = false;
    prepare_rx();
    for (unsigned k = 0; k < 8; ++k) {
        unsigned us;
        int64_t t = esp_timer_get_time();
        if (!acquire_iq(16380, 6, &us)) return;
        char msg[96];
        snprintf(msg, sizeof msg, "MQDR1 %u %lld %u %u\n", k, (long long)t,
                 (unsigned)esp_get_free_heap_size(), (unsigned)esp_get_minimum_free_heap_size());
        reply(msg);
        if (!burst_send_capture(16380, 16, us)) return;
    }
    /* Benchmark the portable decoder separately. Never concatenate RF bursts. */
    const unsigned need = lora_rx_scratch(6);
    void *scratch = heap_caps_aligned_alloc(16, need, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    int8_t *noise = malloc(16384);
    char report[96];
    if (scratch && noise) {
        uint32_t state = 42;
        for (unsigned j = 0; j < 16384; ++j) {
            state = state * 1664525u + 1013904223u;
            noise[j] = (int)(state >> 26) - 32;
        }
        lora_packet_t packet;
        int64_t begin = esp_timer_get_time();
        unsigned hits = lora_rx_decode(noise, 8192, 6, &packet, 1, scratch);
        int64_t dt = esp_timer_get_time() - begin;
        snprintf(report, sizeof report, "BENCH %u %lld %u\n", need, (long long)dt, hits);
    } else {
        snprintf(report, sizeof report, "BENCH %u -1 0\n", need);
    }
    free(noise);
    free(scratch);
    reply(report);
    reply("END\n");
    return;
