(function (root) {
  'use strict';

  // Build edition configuration (auto-rewritten by scripts/build-release.mjs for 'full' and 'demo' packages)
  // - 'dev': development workspace (all 10 stages + Ura, C-triple-tap debug mode enabled)
  // - 'full': commercial full release (all 10 stages + Ura + secrets, debug mode completely disabled)
  // - 'demo': free trial release (playable through STAGE 5 Precision Trial + Shateki + Save Carry-Over Code, debug disabled)
  root.CHRONO_BUILD = Object.freeze({
    version: '1.0.0',
    edition: 'dev',
    allowDebug: true,
    demoMaxStage: 5,
    storeLinks: Object.freeze({
      itch: '',
      booth: '',
      steam: '',
      appStore: '',
      googlePlay: '',
    }),
  });
})(typeof globalThis !== 'undefined' ? globalThis : window);
