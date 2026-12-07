// SIMULATED human-presence check. State this clearly in the final report.
// DEV-ONLY: Simulated photo verification behind a clear interface so a real vision/face detector can replace it in Phase 2.

export type PhotoPresenceSimulationMode = 'AUTO' | 'HUMAN' | 'NO_FACE';

export interface PhotoVerificationOptions {
  simulate?: PhotoPresenceSimulationMode;
}

export interface PhotoVerificationResult {
  passed: boolean;
  simulated: true;
  note: string;
}

export interface PhotoHumanPresenceDetector {
  checkHumanPresence(
    file: Pick<File, 'name' | 'type' | 'size'>,
    options?: PhotoVerificationOptions
  ): Promise<PhotoVerificationResult>;
}

const simulatedDetector: PhotoHumanPresenceDetector = {
  async checkHumanPresence(file, options) {
    const mode = options?.simulate ?? 'AUTO';
    const hasNoFaceMarker = file.name.toLowerCase().includes('noface');
    const passed = mode !== 'NO_FACE' && !hasNoFaceMarker;

    return {
      passed,
      simulated: true,
      note: passed
        ? 'Human presence check: Passed (simulated)'
        : 'Human presence check: Failed (simulated) — no human face detected.',
    };
  },
};

export async function checkHumanPresence(
  file: Pick<File, 'name' | 'type' | 'size'>,
  options?: PhotoVerificationOptions
): Promise<PhotoVerificationResult> {
  return simulatedDetector.checkHumanPresence(file, options);
}
