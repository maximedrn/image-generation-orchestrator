# syntax=docker/dockerfile:1.19
# Single parameterised build for every stable-diffusion.cpp hardware backend.
# Each Compose profile supplies the base images, the extra packages and the
# cmake flag that its accelerator needs; nothing else differs between backends.
ARG BUILD_IMAGE=ubuntu:26.04
ARG RUNTIME_IMAGE=ubuntu:26.04

FROM ${BUILD_IMAGE} AS build

ARG SDCPP_COMMIT=1f843098c1f25f432846aa7e4fc11011b53ff51c
# Empty means "every core the builder has". Set it to cap parallelism on a
# machine that has to stay responsive during the compile.
ARG BUILD_JOBS=""
ARG BUILD_PACKAGES=""
ARG SD_CMAKE_FLAGS=""
ARG TARGETARCH

# Keeping the downloaded archives lets the cache mount serve the next build.
# Mounts never become layers, so the image stays the same size either way.
RUN rm -f /etc/apt/apt.conf.d/docker-clean \
  && echo 'Binary::apt::APT::Keep-Downloaded-Packages "true";' \
    > /etc/apt/apt.conf.d/keep-downloads

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
  --mount=type=cache,target=/var/lib/apt,sharing=locked \
  apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    build-essential ca-certificates ccache cmake curl git ninja-build ${BUILD_PACKAGES}

RUN set -eu; \
  case "${TARGETARCH:-amd64}" in \
    amd64) ort_arch=x64; ort_sha=1254da24fb389cf39dc0ff3451ab48301740ffbfcbaf646849df92f80ee92c57 ;; \
    arm64) ort_arch=aarch64; ort_sha=34ff1c2d0f12e2cf3d33a0c5f82e39792e1d581fbd6968fd7c30d173654be01a ;; \
    *) exit 1 ;; \
  esac; \
  ort_version=1.26.0; \
  curl -fsSL --retry 3 "https://github.com/microsoft/onnxruntime/releases/download/v${ort_version}/onnxruntime-linux-${ort_arch}-${ort_version}.tgz" -o /tmp/onnxruntime.tgz; \
  echo "${ort_sha}  /tmp/onnxruntime.tgz" | sha256sum --check; \
  mkdir /opt/onnxruntime; \
  tar -xzf /tmp/onnxruntime.tgz --strip-components=1 -C /opt/onnxruntime; \
  rm /tmp/onnxruntime.tgz

WORKDIR /src

# Fetching the single pinned commit avoids cloning the full history and every
# submodule revision leading up to it.
RUN git init --quiet . \
  && git remote add origin https://github.com/leejet/stable-diffusion.cpp.git \
  && git fetch --quiet --depth 1 --filter=blob:none origin "${SDCPP_COMMIT}" \
  && git checkout --quiet FETCH_HEAD \
  && git submodule update --init --recursive --depth 1 --jobs 4 \
    examples/server/frontend ggml thirdparty/libwebm thirdparty/libwebp \
  && case "${SD_CMAKE_FLAGS}" in \
    *SD_CUDA[=:]*|*GGML_CUDA[=:]*) git submodule update --init --depth 1 thirdparty/cutlass ;; \
  esac

# Adds SD 1.x and SDXL multi-ControlNet inpainting and the guide endpoint.
COPY config/docker/patches/ /patches/
RUN set -e; for patch in /patches/*.patch; do git apply --verbose "$patch"; done

# ccache makes a commit bump, or a second backend built on the same machine,
# a mostly cached compile instead of a full one.
RUN --mount=type=cache,target=/root/.cache/ccache,sharing=locked \
  cmake -S . -B build -G Ninja \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_C_COMPILER_LAUNCHER=ccache \
    -DCMAKE_CXX_COMPILER_LAUNCHER=ccache \
    -DSD_BUILD_SHARED_LIBS=OFF \
    -DSD_BUILD_SHARED_GGML_LIB=OFF \
    -DSD_OPENSSL=OFF \
    -DSD_SERVER_IMAGE_GUIDES=ON \
    -DSD_GUIDE_ORT_ROOT=/opt/onnxruntime \
    -DGGML_NATIVE=OFF \
    ${SD_CMAKE_FLAGS} \
  && cmake --build build --config Release --target sd-server \
    --parallel "${BUILD_JOBS:-$(nproc)}" \
  && ccache --show-stats

FROM ${RUNTIME_IMAGE} AS runtime

ARG RUNTIME_PACKAGES="libgomp1"

RUN rm -f /etc/apt/apt.conf.d/docker-clean \
  && echo 'Binary::apt::APT::Keep-Downloaded-Packages "true";' \
    > /etc/apt/apt.conf.d/keep-downloads

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
  --mount=type=cache,target=/var/lib/apt,sharing=locked \
  apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    ca-certificates curl ${RUNTIME_PACKAGES} \
  && useradd --create-home --uid 10001 engine \
  && mkdir -p /var/lib/sd-server \
  && chown engine:engine /var/lib/sd-server

COPY --from=build /src/build/bin/sd-server /usr/local/bin/sd-server
COPY --from=build /opt/onnxruntime/lib/libonnxruntime.so.*.*.* /opt/onnxruntime/lib/libonnxruntime_providers_shared.so /usr/local/lib/
COPY --from=build /opt/onnxruntime/LICENSE /opt/onnxruntime/ThirdPartyNotices.txt /usr/local/share/doc/onnxruntime/
RUN ldconfig

# Give relative server paths a stable directory owned by the engine user.
WORKDIR /var/lib/sd-server

USER engine

EXPOSE 8080

ENTRYPOINT ["sd-server"]
