// The desktop account owner Worker: the Server installation in the desktop
// human-account directory (writer lock, migrations, import) plus local-account
// password record upgrades and the ServerSpaces ledger over the same owner port.
import { serveServerCoreOwner } from "@opencraft/storage-node/server-owner-serve";
import { localAccountPasswordUpgrade } from "@opencraft/access-control/local-account-upgrade-owner";
import { serverSpacesOwnerMethods } from "@opencraft/access-control/server-spaces-domain";

serveServerCoreOwner((owner) => {
  const spaces = serverSpacesOwnerMethods(owner);
  return {
    methods: {
      /** Compare-and-set on enabled, version and the verified record; see `localAccountPasswordUpgrade`. */
      upgradeLocalPassword: localAccountPasswordUpgrade(owner.database),
      ...spaces.methods,
    },
  };
});
