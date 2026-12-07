import { PluginManager, Hook } from "@server/utils/PluginManager";
import config from "../plugin.json";
import askBasis from "./api/askBasis";

PluginManager.add([
  {
    ...config,
    type: Hook.API,
    value: askBasis,
  },
]);
