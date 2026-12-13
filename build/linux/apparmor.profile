abi <abi/4.0>,
include <tunables/global>

profile dreamfield-studio /opt/Dreamfield-Studio/dreamfield-studio flags=(unconfined) {
  userns,
  include if exists <local/dreamfield-studio>
}
