"use strict";
/**
 * output_dir_match.cjs
 * 判断"完成"目录下的某个子文件夹是不是这部剧的成片目录。
 * 旧逻辑用"文件夹名包含剧名"，剧名短时会串剧：剧名「爱」会匹配到「爱的代价」「错爱」，
 * 别的剧的 1-1.mp4 会被当成本剧成片，并被写进已跑指纹锁死。
 * 现在只认：完全同名，或 剧名 + 分隔符 + 后缀（如「爱_v2」「爱 (重跑)」「爱-0912」）。
 */

const SUFFIX_SEPARATORS = ["_", "-", " ", "(", "（", "[", "【", ".", "·", "—"];

function normName(s) {
  return String(s || "")
    .normalize("NFKC")
    .trim()
    .toLowerCase();
}

function isSameDramaFolderName(folderName, dramaTitle) {
  const f = normName(folderName);
  const t = normName(dramaTitle);
  if (!f || !t) return false;
  if (f === t) return true;
  if (!f.startsWith(t)) return false;
  const next = f.charAt(t.length);
  return SUFFIX_SEPARATORS.some((sep) => normName(sep) === next);
}

module.exports = { isSameDramaFolderName };
