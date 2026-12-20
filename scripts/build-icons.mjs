// 可选，只有替换图标时需要本机 Inkscape。安装、测试与部署使用已生成文件。
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const source=fileURLToPath(new URL('./app-icon.svg',import.meta.url));
const values=[192,512].map(size=>{
  const png=execFileSync('inkscape',[source,'--export-type=png','--export-width='+size,'--export-filename=-']);
  if(png.readUInt32BE(0)!==0x89504e47||png.readUInt32BE(16)!==size||png.readUInt32BE(20)!==size)throw Error('PNG');
  return "  "+size+":'"+png.toString('base64')+"',";
});
writeFileSync(new URL('../src/app/home_icons.ts',import.meta.url),
  '// Generated from scripts/app-icon.svg via node scripts/build-icons.mjs\nexport const homeIcons={\n'+values.join('\n')+'\n} as const;\n');
