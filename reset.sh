#!/bin/bash

#/home/devendra
#./home/dp/.local/share/JetBrains/IntelliJIdea2020.1
#~/.IntelliJIdea2019.3/config/eval
#./home/dp/.config/JetBrains/IntelliJIdea2020.1 - main path for it
#./home/dp/.cache/JetBrains/IntelliJIdea2020.1


echo "removeing evaluation key"
rm -rf ~/.config/JetBrains/IntelliJIdea2020.1/eval
#rm -rf ~/.IntelliJIdea2019.3/config/eval
#rm ~/.IntelliJIdea2018.3/config/eval/idea183.evaluation.key

echo "resetting evalsprt in options.xml"
sed -i '/evlsprt/d' ~/.config/JetBrains/IntelliJIdea2020.1/options/other.xml
# sed -i '/evlsprt/d' ~/.IntelliJIdea2019.3/config/options/other.xml

echo "resetting evalsprt in prefs.xml"
sed -i '/evlsprt/d' ~/.java/.userPrefs/prefs.xml

echo "removing /.java/.userPrefs"
rm -rf ~/.java/.userPrefs