// Expo Config Plugin: Android Option A Call Audio Capture
// (AccessibilityService + ForegroundService(microphone) + AudioRecord(VOICE_RECOGNITION) + Android 13+ SpeechRecognizer Pipe).
const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
  withStringsXml,
} = require('expo/config-plugins');

const ANDROID_PACKAGE = 'click.kinshield.mobile';
const CALL_AUDIO_PACKAGE = `${ANDROID_PACKAGE}.callaudio`;
const REQUIRED_PERMISSIONS = [
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
];

function ensurePermission(manifest, name) {
  if (!manifest['uses-permission']) {
    manifest['uses-permission'] = [];
  }
  const exists = manifest['uses-permission'].some(
    (entry) => entry?.$?.['android:name'] === name,
  );
  if (!exists) {
    manifest['uses-permission'].push({ $: { 'android:name': name } });
  }
}

function ensureRecognitionServiceQuery(manifest) {
  if (!manifest.queries) {
    manifest.queries = [{}];
  }
  const queryBlock = manifest.queries[0];
  if (!queryBlock.intent) {
    queryBlock.intent = [];
  }
  const hasSpeechAction = queryBlock.intent.some((item) =>
    item?.action?.some(
      (action) =>
        action?.$?.['android:name'] === 'android.speech.RecognitionService',
    ),
  );
  if (!hasSpeechAction) {
    queryBlock.intent.push({
      action: [
        {
          $: {
            'android:name': 'android.speech.RecognitionService',
          },
        },
      ],
    });
  }
}

function upsertByName(list, item) {
  const targetName = item?.$?.['android:name'];
  const idx = list.findIndex((entry) => entry?.$?.['android:name'] === targetName);
  if (idx >= 0) {
    list[idx] = item;
  } else {
    list.push(item);
  }
}

function withCallAudioStrings(config) {
  return withStringsXml(config, (mod) => {
    const resources = mod.modResults.resources;
    if (!resources.string) {
      resources.string = [];
    }
    const name = 'kinshield_call_accessibility_description';
    const value =
      'Giúp KinShield duy trì thu âm giọng nói chế độ 1 máy (VOICE_RECOGNITION) để cảnh báo cuộc gọi lừa đảo khi bật loa ngoài. Không đọc nội dung màn hình hay mật khẩu.';
    const existing = resources.string.find((item) => item?.$?.name === name);
    if (existing) {
      existing._ = value;
    } else {
      resources.string.push({
        $: { name },
        _: value,
      });
    }
    return mod;
  });
}

function withCallAudioManifest(config) {
  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    REQUIRED_PERMISSIONS.forEach((perm) => ensurePermission(manifest, perm));
    ensureRecognitionServiceQuery(manifest);

    const application = manifest.application?.[0];
    if (!application) return mod;

    if (!application.service) application.service = [];

    upsertByName(application.service, {
      $: {
        'android:name': `${CALL_AUDIO_PACKAGE}.KinShieldCallAccessibilityService`,
        'android:label': 'KinShield Bảo vệ cuộc gọi (1 máy)',
        'android:permission': 'android.permission.BIND_ACCESSIBILITY_SERVICE',
        'android:exported': 'true',
      },
      'intent-filter': [
        {
          action: [
            {
              $: {
                'android:name':
                  'android.accessibilityservice.AccessibilityService',
              },
            },
          ],
        },
      ],
      'meta-data': [
        {
          $: {
            'android:name': 'android.accessibilityservice',
            'android:resource': '@xml/kinshield_call_accessibility_config',
          },
        },
      ],
    });

    upsertByName(application.service, {
      $: {
        'android:name': `${CALL_AUDIO_PACKAGE}.KinShieldCallCaptureService`,
        'android:exported': 'false',
        'android:foregroundServiceType': 'microphone',
      },
    });

    return mod;
  });
}

function withCallAudioSources(config) {
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const srcDir = path.join(
        mod.modRequest.projectRoot,
        'plugins',
        'android-callaudio',
      );
      const destDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        ...CALL_AUDIO_PACKAGE.split('.'),
      );

      fs.mkdirSync(destDir, { recursive: true });
      const ktFiles = fs
        .readdirSync(srcDir)
        .filter((file) => file.endsWith('.kt'));
      for (const file of ktFiles) {
        fs.copyFileSync(path.join(srcDir, file), path.join(destDir, file));
      }

      const xmlSrc = path.join(srcDir, 'kinshield_call_accessibility_config.xml');
      if (fs.existsSync(xmlSrc)) {
        const xmlDestDir = path.join(
          mod.modRequest.platformProjectRoot,
          'app',
          'src',
          'main',
          'res',
          'xml',
        );
        fs.mkdirSync(xmlDestDir, { recursive: true });
        fs.copyFileSync(
          xmlSrc,
          path.join(xmlDestDir, 'kinshield_call_accessibility_config.xml'),
        );
      }

      return mod;
    },
  ]);
}

function withCallAudioMainApplication(config) {
  return withMainApplication(config, (mod) => {
    let contents = mod.modResults.contents;
    const importLine = `import ${CALL_AUDIO_PACKAGE}.KinShieldCallAudioPackage`;

    if (!contents.includes(importLine)) {
      contents = contents.replace(
        /^(package\s+[^\r\n]+[\r\n]+)/m,
        `$1\n${importLine}\n`,
      );
    }

    if (!contents.includes('KinShieldCallAudioPackage()')) {
      if (contents.includes('PackageList(this).packages.apply {')) {
        contents = contents.replace(
          'PackageList(this).packages.apply {',
          'PackageList(this).packages.apply {\n              add(KinShieldCallAudioPackage())',
        );
      } else if (contents.includes('PackageList(this).packages')) {
        contents = contents.replace(
          'PackageList(this).packages',
          'PackageList(this).packages.apply { add(KinShieldCallAudioPackage()) }',
        );
      }
    }

    mod.modResults.contents = contents;
    return mod;
  });
}

module.exports = function withKinShieldCallAudio(config) {
  let next = withCallAudioStrings(config);
  next = withCallAudioManifest(next);
  next = withCallAudioSources(next);
  next = withCallAudioMainApplication(next);
  return next;
};
