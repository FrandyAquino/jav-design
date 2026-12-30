import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

export function launchFirefox(profile) {
  const {firefox}=createRequire(import.meta.url)(process.env.PW_CORE||'playwright-core');
  assert.ok(!process.env.JAV_BENCH_DESKTOP && /firefox$/i.test(firefox.executablePath()));
  // Playwright crea un perfil nuevo por proceso. El servidor y la página solo usan loopback.
  return firefox.launch({
    headless:true,timeout:20000,
    firefoxUserPrefs:{'network.proxy.type':1,'network.proxy.http':'127.0.0.1','network.proxy.http_port':1,
      'network.proxy.ssl':'127.0.0.1','network.proxy.ssl_port':1,'network.proxy.no_proxies_on':'localhost,127.0.0.1',
      'signon.rememberSignons':false,'datareporting.healthreport.uploadEnabled':false},
    env:{...process.env,MOZ_HEADLESS:'1',...(profile?{
      MOZ_PROFILER_STARTUP:'1',MOZ_PROFILER_STARTUP_FILTERS:'GeckoMain',
      MOZ_PROFILER_STARTUP_FEATURES:'nostacksampling',MOZ_PROFILER_SHUTDOWN:profile,
    }:{})},
  });
}
