#!/usr/bin/env bash
# 装进安装包的精简版 FFmpeg（Signal 网页桥用来把动图转成 GIF / MP4、裁剪片段）。
# 只编需要的部分：常见视频 / 动图的解码、缩放和调色板滤镜、GIF 编码，MP4 用 Windows 自带的 H.264 编码器（Media Foundation）。
# 不含 GPL 组件（没有 x264），按 LGPL 2.1 分发；源码地址和配置写在 ffmpeg-LICENSE.txt 里。
set -euo pipefail
VERSION="${FFMPEG_VERSION:-n7.1.1}"
OUT="${1:?output directory}"
WORK="$(mktemp -d)"
git clone --depth 1 --branch "$VERSION" https://github.com/FFmpeg/FFmpeg.git "$WORK/src"
cd "$WORK/src"
CONFIG=(
  --target-os=mingw32 --arch=x86_64 --cross-prefix=x86_64-w64-mingw32- --pkg-config=false
  --enable-static --disable-shared --disable-debug --disable-doc --disable-network --disable-autodetect
  --disable-ffplay --disable-ffprobe --disable-everything --enable-small
  --enable-mediafoundation --enable-w32threads
  --enable-protocol=file,pipe
  --enable-demuxer=mov,matroska,gif,image2,webp_pipe,image_webp_pipe,image_png_pipe,image_jpeg_pipe
  --enable-decoder=h264,hevc,vp8,vp9,mpeg4,gif,png,mjpeg,webp
  --enable-parser=h264,hevc,vp8,vp9,mpeg4video,png,gif,webp,mjpeg
  --enable-encoder=gif,h264_mf
  --enable-muxer=gif,mp4,mov
  --enable-filter=fps,scale,split,palettegen,paletteuse,trim,setpts,format,null,copy,pad,crop
  --enable-swscale --enable-bsf=h264_mp4toannexb,extract_extradata,vp9_superframe_split
  --extra-ldflags=-static
)
./configure "${CONFIG[@]}"
make -j"$(nproc)" ffmpeg.exe
x86_64-w64-mingw32-strip ffmpeg.exe
mkdir -p "$OUT"
cp ffmpeg.exe "$OUT/ffmpeg.exe"
{
  echo "FFmpeg $VERSION — https://ffmpeg.org"
  echo "Licensed under the GNU Lesser General Public License v2.1 or later (no GPL components enabled)."
  echo "Source: https://github.com/FFmpeg/FFmpeg/tree/$VERSION"
  echo "Configuration: ${CONFIG[*]}"
} > "$OUT/ffmpeg-LICENSE.txt"
ls -la "$OUT"
