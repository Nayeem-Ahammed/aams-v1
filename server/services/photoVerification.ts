import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { PhotoPresenceSimulationMode } from '../../src/services/photoVerification.ts';
import type { AppEnv } from '../config/env.ts';
import { AppError } from '../utils/AppError.ts';

export interface ServerPhotoVerificationInput {
  originalName: string;
  buffer?: Buffer;
  mimeType?: string;
  simulate?: string;
  humanDetected?: string;
}

export type PhotoVerificationSource = 'gemini' | 'heuristic' | 'simulated';

export interface ServerPhotoVerificationResult {
  passed: boolean;
  simulated: boolean;
  source: PhotoVerificationSource;
  category?: string;
  note: string;
}

export interface ServerPhotoHumanPresenceDetector {
  checkHumanPresence(
    input: ServerPhotoVerificationInput,
    appEnv: Pick<AppEnv, 'NODE_ENV'>
  ): Promise<ServerPhotoVerificationResult>;
}

const VALID_GEMINI_HUMAN_CATEGORIES = new Set(['HUMAN_PORTRAIT']);

function extractStatusCode(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const candidate = err as { status?: unknown; statusCode?: unknown };
  if (typeof candidate.status === 'number') return candidate.status;
  if (typeof candidate.statusCode === 'number') return candidate.statusCode;
  return undefined;
}

function isRetryableGeminiError(err: unknown): boolean {
  const status = extractStatusCode(err);
  if (status === 429 || (status !== undefined && status >= 500)) return true;
  if (err instanceof Error && /network|timeout|ECONNRESET|ETIMEDOUT|fetch failed/i.test(err.message)) {
    return true;
  }
  return false;
}

function mapGeminiError(err: unknown): AppError {
  const status = extractStatusCode(err);
  const rawMsg = err instanceof Error ? err.message : 'AI photo verification service failed.';

  if (status === 400 || status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(rawMsg)) {
    return new AppError(
      502,
      'AI_VERIFICATION_AUTH_ERROR',
      'AI photo verification key is invalid or unauthorized. Please check Settings > Secrets.'
    );
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(rawMsg)) {
    return new AppError(
      429,
      'AI_VERIFICATION_RATE_LIMIT',
      'AI photo verification quota exceeded. Please try again shortly.'
    );
  }
  return new AppError(
    502,
    'AI_VERIFICATION_UNAVAILABLE',
    'Unable to verify photo with AI service right now. Please try again.'
  );
}

async function verifyWithGeminiVision(
  buffer: Buffer,
  mimeType: string
): Promise<ServerPhotoVerificationResult | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const imagePart = {
    inlineData: {
      mimeType: mimeType || 'image/jpeg',
      data: buffer.toString('base64'),
    },
  };
  const textPart = {
    text: 'Examine this 300x300 uploaded admission photo and determine whether it clearly depicts a real human person/face.',
  };

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts: [imagePart, textPart] },
        config: {
          systemInstruction:
            'You are a strict university admission photo verifier. Set isHuman=true and category=HUMAN_PORTRAIT ONLY when the image is a real photograph showing a clearly visible human face/person (glasses, beard, or hijab/headscarf are valid). ' +
            'Set isHuman=false for ANY non-human or invalid image: animals, pets, birds, cars, vehicles, buildings, landscapes, flowers, food, objects, cartoons, anime, drawings, 3D renders, logos, icons, signatures, text, documents, screenshots, blank/solid colors, or images where no human face is clearly recognizable.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              isHuman: {
                type: Type.BOOLEAN,
                description: 'True only when a real human person/face is clearly visible.',
              },
              category: {
                type: Type.STRING,
                description:
                  'One of: HUMAN_PORTRAIT, ANIMAL, OBJECT, LANDSCAPE, CARTOON_OR_ART, DOCUMENT_OR_TEXT, BLANK_OR_SOLID, OTHER.',
              },
              confidence: {
                type: Type.NUMBER,
                description: 'Confidence between 0.0 and 1.0.',
              },
              reason: {
                type: Type.STRING,
                description: 'Brief plain-language explanation under 15 words.',
              },
            },
            required: ['isHuman', 'category', 'confidence', 'reason'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('Empty response from Gemini Vision.');
      }

      const parsed = JSON.parse(rawText) as {
        isHuman?: unknown;
        category?: unknown;
        confidence?: unknown;
        reason?: unknown;
      };

      if (typeof parsed.isHuman !== 'boolean') {
        throw new Error('Invalid schema response from Gemini Vision.');
      }

      const category =
        typeof parsed.category === 'string' ? parsed.category.trim().toUpperCase() : 'OTHER';
      const confidence =
        typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
          ? parsed.confidence
          : 1;
      const reason =
        typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim()
          : parsed.isHuman
            ? 'Human face verified.'
            : 'No human detected.';

      const passed =
        parsed.isHuman &&
        VALID_GEMINI_HUMAN_CATEGORIES.has(category) &&
        confidence >= 0.65;

      return {
        passed,
        simulated: false,
        source: 'gemini',
        category,
        note: passed
          ? 'Human verification passed (OK).'
          : `Not a human photo: ${reason}`,
      };
    } catch (err) {
      lastError = err;
      if (attempt === 0 && isRetryableGeminiError(err)) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        continue;
      }
      break;
    }
  }

  throw mapGeminiError(lastError);
}

const serverHumanDetector: ServerPhotoHumanPresenceDetector = {
  async checkHumanPresence(input, appEnv) {
    const hasNoFaceMarker = (input.originalName || '').toLowerCase().includes('noface');

    // In production the DEV-ONLY simulate field is always ignored
    const rawSim =
      appEnv.NODE_ENV === 'production'
        ? 'AUTO'
        : ((input.simulate ?? 'AUTO').trim().toUpperCase() as PhotoPresenceSimulationMode);

    if (rawSim === 'NO_FACE' || hasNoFaceMarker) {
      return {
        passed: false,
        simulated: true,
        source: 'simulated',
        note: 'No human detected in the uploaded photo. Please upload your own photo.',
      };
    }

    if (
      appEnv.NODE_ENV !== 'test' &&
      input.buffer &&
      input.buffer.length >= 512 &&
      (input.mimeType === 'image/jpeg' || input.mimeType === 'image/png')
    ) {
      const geminiResult = await verifyWithGeminiVision(input.buffer, input.mimeType);
      if (geminiResult) {
        return geminiResult;
      }
    }

    if (input.humanDetected === 'false') {
      return {
        passed: false,
        simulated: false,
        source: 'heuristic',
        note: 'No human detected in the uploaded photo. Please upload your own photo.',
      };
    }

    return {
      passed: true,
      simulated: true,
      source: input.humanDetected === 'true' ? 'heuristic' : 'simulated',
      note: 'Human verification passed (OK).',
    };
  },
};

export async function checkServerHumanPresence(
  input: ServerPhotoVerificationInput,
  appEnv: Pick<AppEnv, 'NODE_ENV'>,
  detector: ServerPhotoHumanPresenceDetector = serverHumanDetector
): Promise<ServerPhotoVerificationResult> {
  return detector.checkHumanPresence(input, appEnv);
}
