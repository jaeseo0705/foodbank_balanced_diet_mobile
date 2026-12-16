import { isRunningInExpoGo } from 'expo';
import { parseNutrition } from './nutritionParser';
import { getVisionModule } from '../../modules/foodbank-vision-ocr';
import { OcrError, type OcrAvailability, type OcrResult } from './ocr.types';

export function getOcrAvailability(): OcrAvailability {
  return getVisionModule() ? 'ready' : 'rebuild-required';
}

export async function recognizeNutritionText(uri: string): Promise<OcrResult> {
  const module = getVisionModule();
  if (!module) throw new OcrError('rebuild-required', isRunningInExpoGo()
    ? '지금은 Expo Go로 열려 있어 글자를 읽을 수 없습니다. 기기의 앱 목록에서 ‘영양성분 입력’ 앱을 열어 주세요. 앱이 없으면 터미널에서 npm run android를 실행해 설치합니다.'
    : '설치된 앱에 글자 읽기 기능이 없습니다. 터미널에서 npm run android를 실행해 앱을 다시 설치해 주세요.');
  if (!uri.startsWith('file://') && !uri.startsWith('content://')) throw new OcrError('invalid-image', '사진을 다시 선택해 주세요.');
  try {
    const result = await module.recognizeText(uri);
    try {
      return { ...result, nutrition: parseNutrition(result.lines, result.text), nutritionError: undefined };
    } catch (error) {
      if (__DEV__) console.warn('[nutrition-parser]', error);
      return { ...result, nutrition: undefined, nutritionError: '영양정보를 정리하지 못했습니다. 사진을 다시 선택하거나 직접 입력해 주세요.' };
    }
  } catch {
    throw new OcrError('recognition-failed', '사진의 글자를 읽지 못했습니다. 선명한 영양성분표 사진으로 다시 시도해 주세요.');
  }
}
