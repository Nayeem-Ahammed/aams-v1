// SIMULATED human-presence check. State this clearly in the final report.
import type { PhotoPresenceSimulationMode } from '../../src/services/photoVerification.ts';
import type { AppEnv } from '../config/env.ts';

export interface ServerPhotoVerificationInput {
  originalName: string;
  simulate?: string;
}

export interface ServerPhotoVerificationResult {
  passed: boolean;
  simulated: true;
  note: string;
}

export interface ServerPhotoHumanPresenceDetector {
  checkHumanPresence(
    input: ServerPhotoVerificationInput,
    appEnv: Pick<AppEnv, 'NODE_ENV'>
  ): Promise<ServerPhotoVerificationResult>;
}

const simulatedServerDetector: ServerPhotoHumanPresenceDetector = {
  async checkHumanPresence(input, appEnv) {
    const hasNoFaceMarker = (input.originalName || '').toLowerCase().includes('noface');

    // In production the DEV-ONLY simulate field is always ignored
    const rawSim =
      appEnv.NODE_ENV === 'production'
        ? 'AUTO'
        : ((input.simulate ?? 'AUTO').trim().toUpperCase() as PhotoPresenceSimulationMode);

    const passed = rawSim !== 'NO_FACE' && !hasNoFaceMarker;

    return {
      passed,
      simulated: true,
      note: passed
        ? 'Human presence check: Passed (simulated)'
        : 'Human presence check: Failed (simulated) — no human face detected.',
    };
  },
};

export async function checkServerHumanPresence(
  input: ServerPhotoVerificationInput,
  appEnv: Pick<AppEnv, 'NODE_ENV'>,
  detector: ServerPhotoHumanPresenceDetector = simulatedServerDetector
): Promise<ServerPhotoVerificationResult> {
  return detector.checkHumanPresence(input, appEnv);
}
