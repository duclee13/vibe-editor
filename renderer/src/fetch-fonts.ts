import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';

const MONTSERRAT_BASE =
  'https://raw.githubusercontent.com/JulietaUla/Montserrat/master/fonts/ttf';

export const REQUIRED_FONTS = [
  'Montserrat-ExtraBold.ttf',
  'Montserrat-Bold.ttf',
  'Montserrat-SemiBold.ttf',
] as const;

export const BUNDLED_EDITORIAL_FONTS = [
  { fileName: 'UTM-Neutra.ttf', family: 'UTM Neutra' },
  { fileName: 'ArnoPro-Regular.otf', family: 'Arno Pro' },
] as const;

function downloadFile(url: string, destPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = (targetUrl: string, redirectsLeft: number) => {
      https
        .get(targetUrl, (res) => {
          if (
            res.statusCode &&
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location
          ) {
            if (redirectsLeft <= 0) {
              reject(new Error(`Too many redirects fetching ${url}`));
              return;
            }
            request(res.headers.location, redirectsLeft - 1);
            return;
          }
          if (res.statusCode !== 200) {
            reject(new Error(`HTTP ${res.statusCode} when fetching ${targetUrl}`));
            return;
          }
          const tmpPath = `${destPath}.part`;
          const fileStream = fs.createWriteStream(tmpPath);
          res.pipe(fileStream);
          fileStream.on('finish', () => {
            fileStream.close();
            fs.renameSync(tmpPath, destPath);
            resolve();
          });
          fileStream.on('error', (err) => {
            fs.rmSync(tmpPath, { force: true });
            reject(err);
          });
        })
        .on('error', reject);
    };
    request(url, 5);
  });
}

export async function ensureMontserratFonts(fontsDir: string): Promise<string[]> {
  fs.mkdirSync(fontsDir, { recursive: true });
  const loadedPaths: string[] = [];

  for (const fileName of REQUIRED_FONTS) {
    const fullPath = path.join(fontsDir, fileName);
    if (!fs.existsSync(fullPath) || fs.statSync(fullPath).size < 10_000) {
      const url = `${MONTSERRAT_BASE}/${fileName}`;
      console.log(`[fonts] Downloading ${fileName} from official Montserrat repository...`);
      await downloadFile(url, fullPath);
    }
    loadedPaths.push(fullPath);
  }

  return loadedPaths;
}

if (require.main === module) {
  const targetDir = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.resolve(__dirname, '..', 'fonts');
  ensureMontserratFonts(targetDir)
    .then((paths) => {
      console.log(`[fonts] Ready (${paths.length} files):`, paths.join(', '));
    })
    .catch((err) => {
      console.error('[fonts] Warning: Could not download Montserrat fonts:', err);
      process.exitCode = 1;
    });
}
