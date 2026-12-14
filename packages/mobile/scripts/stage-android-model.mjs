import { mkdir, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.env.CAPACITOR_PLATFORM_NAME === 'android') {
  const android = fileURLToPath(new URL('../android/', import.meta.url));
  const weight = 'public/models/nomic-ai/nomic-embed-text-v1/onnx/model.onnx';
  const destination = join(android, 'matching_model/src/main/assets', weight);
  await mkdir(dirname(destination), { recursive: true });
  await rename(join(android, 'app/src/main/assets', weight), destination);
}
