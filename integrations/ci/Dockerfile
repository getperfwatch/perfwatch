# ghcr.io/getperfwatch/perfwatch-ci: perfwatch.sh with curl and jq, for any CI system that runs a step in an image.
#   perfwatch deploy | perfwatch check   (see perfwatch.sh for the variables)
FROM alpine:3.25
RUN apk add --no-cache curl jq ca-certificates
COPY perfwatch.sh /usr/local/bin/perfwatch
CMD ["perfwatch"]
